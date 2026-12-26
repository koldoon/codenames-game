import * as fs from 'fs';
import * as path from 'path';
import { Subject } from 'rxjs';
import { ErrorCode } from '../../api/api_error';
import { GameStatus } from '../../api/game_status';
import { PlayerType } from '../../api/player_type';
import { assert } from '../../core/assert';
import { asyncDelay } from '../../core/async_delay';
import { bindClass } from '../../core/bind_class';
import { createGameError } from '../../core/create_game_error';
import { Logecom } from '../../core/logecom/logecom';
import { OnApplicationInit } from '../../core/on_application_init';
import { Agent } from '../../model/agent';
import { Side } from '../../model/agent_side';
import { GameEvent } from '../../model/game_log_item';
import { GameModel } from '../../model/game_model';
import { GameMove } from '../../model/game_move';
import { PlayerSession, Room } from '../../model/room';
import { appRoot } from '../../root';
import { DictionariesService } from './dictionaries_service';
import { RoomStore } from './room_store';

type GameId = string;
const t_1hour = 1000 * 60 * 60;

/**
 * Manages rooms lifecycle: creation, players presence,
 * sequential rounds inside a room, cleanup and persistence.
 *
 * Replaces the old GamesService ("games chain" architecture):
 * one room = one stable link, rounds run one after another inside it.
 * See docs/technical/16-rooms-and-socketio.md.
 *
 * The service is the source of truth about what happens in rooms and
 * announces it via Subjects; the transport layer (RoomsGateway) only
 * translates these events into socket.io pushes.
 */
export class RoomsService implements OnApplicationInit {
    totalGamesPlayed = 0;

    /** Every in-game event (uncover / hint / game finished) */
    readonly gameEvents$ = new Subject<{ room: Room, event: GameEvent }>();
    /** Room player composition changed (join / leave) */
    readonly playersChanged$ = new Subject<Room>();
    /** A new round has been started in the room */
    readonly gameStarted$ = new Subject<{ room: Room, game: GameModel }>();

    private readonly logger = Logecom.createLogger(RoomsService.name);
    private readonly obsoleteGamesFile = path.join(appRoot, '../data/games.json');

    constructor(
        private dictionaries: DictionariesService,
        private store: RoomStore) {
        bindClass(this);
    }

    async init() {
        process.on('SIGINT', this.storeAndExit);
        process.on('SIGTERM', this.storeAndExit);

        await this.store.loadAll?.();
        this.removeObsoleteGamesFile();
        this.beginRoomsCleanupCycle(t_1hour);
    }

    /**
     * Creates a new room and starts the first round in it.
     */
    async createRoom(dictionaryId: number = 0): Promise<Room> {
        const room = new Room();
        room.dictionaryId = dictionaryId;

        const game = this.startNextRound(room);
        await this.store.save(room);

        this.logger.log(`Room created: ${room.id} (dict: ${dictionaryId}, game: ${game.id})`);
        return room;
    }

    async getRoom(roomId: GameId): Promise<Room> {
        const room = await this.store.get(roomId);
        assert.found(room, createGameError(ErrorCode.RoomNotFound));
        return room;
    }

    /**
     * Registers a player session in the room (replaces the old
     * "ws socket in game set" accounting). Presence is runtime-only.
     */
    async joinRoom(roomId: GameId, session: PlayerSession): Promise<Room> {
        const room = await this.getRoom(roomId);

        const existing = room.players.findIndex(p => p.socketId == session.socketId);
        if (existing >= 0)
            room.players[existing] = session;
        else
            room.players.push(session);

        room.lastActivityAt = Date.now();
        await this.store.save(room);
        this.playersChanged$.next(room);
        return room;
    }

    async leaveRoom(roomId: GameId, socketId: string): Promise<Room | null> {
        const room = await this.store.get(roomId);
        if (!room)
            return null;

        room.players = room.players.filter(p => p.socketId != socketId);
        room.lastActivityAt = Date.now();
        await this.store.save(room);
        this.playersChanged$.next(room);
        return room;
    }

    getRoomState(room: Room) {
        return {
            playersCount: room.players.length,
            gamesInRoom: room.gamesInRoom,
            isFinished: !room.currentGame || room.currentGame.isFinished
        };
    }

    /**
     * Builds the client-facing status of the current round.
     * Board is role-aware: spymaster sees all sides,
     * regular players see only uncovered cards (same as old getGameStatus).
     */
    getGameStatus(room: Room, playerType: PlayerType): GameStatus {
        const game = room.currentGame;
        assert.found(game, createGameError(ErrorCode.NoActiveGame));

        let board: Agent[];
        if (playerType == PlayerType.Spymaster) {
            board = game.board.map(card => <Agent>{
                name: card.name,
                side: card.side,
                uncovered: card.uncovered
            });
        }
        else {
            board = game.board.map(card => <Agent>{
                name: card.name,
                side: card.uncovered ? card.side : Side.UNKNOWN
            });
        }

        return {
            id: game.id,
            redLeft: game.redLeft,
            blueLeft: game.blueLeft,
            move: game.move,
            isFinished: game.isFinished,
            gameInRoom: game.indexInRoom,
            log: game.events,
            board
        };
    }

    /**
     * Starts the next round inside the room.
     * Only allowed when the current round is finished.
     */
    async startNextGame(roomId: GameId): Promise<Room> {
        const room = await this.getRoom(roomId);

        if (room.currentGame && !room.currentGame.isFinished)
            assert.value(false, createGameError(ErrorCode.GameNotFinished));

        const game = this.startNextRound(room);
        await this.store.save(room);

        this.logger.log(`Room ${room.id}: round ${room.gamesInRoom} started (game: ${game.id})`);
        return room;
    }

    async uncoverAgent(roomId: GameId, agentIndex: number): Promise<Agent> {
        const room = await this.getRoom(roomId);
        const game = room.currentGame;
        assert.found(game, createGameError(ErrorCode.NoActiveGame));
        assert.found(game.board[agentIndex], createGameError(ErrorCode.AgentNotFound));

        const eventsBefore = game.events.length;
        const agent = game.uncoverAgent(agentIndex);
        assert.value(agent, createGameError(ErrorCode.UncoverNotAllowed));

        for (let i = eventsBefore; i < game.events.length; i++)
            this.gameEvents$.next({ room, event: game.events[i] });

        room.lastActivityAt = Date.now();
        if (game.isFinished) {
            this.totalGamesPlayed += 1;
            this.rememberFinishedGame(room, game);
        }
        await this.store.save(room);

        return agent;
    }

    async commitCode(roomId: GameId, message: string): Promise<GameMove> {
        const room = await this.getRoom(roomId);
        const game = room.currentGame;
        assert.found(game, createGameError(ErrorCode.NoActiveGame));

        const [hint, count_s] = message.trim().split(/[\s,;]+/);
        const count = Number(count_s);
        assert.value(hint != '', createGameError(ErrorCode.WrongSpymasterHint));
        assert.range(count, [0, (game.boardSize - 1) / 3 + 1], 'Invalid code word match count');

        const move = game.commitHint(hint, count);
        assert.value(move, createGameError(ErrorCode.GameIsFinished));

        this.gameEvents$.next({ room, event: game.events[game.events.length - 1] });
        room.lastActivityAt = Date.now();
        await this.store.save(room);
        return move;
    }

    /**
     * Removes rooms untouched for "intervalMs".
     * Unlike the old games-chain cleanup, a room is a single entity now:
     * there are no "chain ancestors" to keep alive — the link IS the room.
     */
    private beginRoomsCleanupCycle(intervalMs: number) {
        const run = async () => {
            const stale = await this.store.listStale(intervalMs);
            for (const room of stale) {
                await this.store.delete(room.id);
                this.logger.log(`Room removed (inactive): ${room.id}`);
            }

            await asyncDelay(intervalMs);
            run();
        };
        run();
    }

    private startNextRound(room: Room): GameModel {
        if (room.currentGame && room.currentGame.isFinished)
            this.rememberFinishedGame(room, room.currentGame);

        const game = new GameModel();
        game.indexInRoom = ++room.gamesInRoom;
        game.init(this.dictionaries.getRandomWords(room.dictionaryId, game.boardSize));

        room.currentGame = game;
        room.lastActivityAt = Date.now();
        this.gameStarted$.next({ room, game });
        return game;
    }

    private rememberFinishedGame(room: Room, game: GameModel) {
        if (room.gamesHistory.some(record => record.id == game.id))
            return;

        room.gamesHistory.push({
            id: game.id,
            gamesInRoom: game.indexInRoom,
            finishedAt: Date.now()
        });
    }

    /**
     * The old "games chain" persisted state in data/games.json.
     * Rooms architecture uses rooms.json instead; the obsolete file
     * is ignored and removed on startup (decision #6, spec §16.2).
     */
    private removeObsoleteGamesFile() {
        if (!fs.existsSync(this.obsoleteGamesFile))
            return;

        try {
            fs.unlinkSync(this.obsoleteGamesFile);
            this.logger.warn('Removed obsolete data/games.json (rooms architecture, see docs/technical/16)');
        }
        catch (e) {
            this.logger.warn('Unable to remove obsolete data/games.json', e);
        }
    }

    private async storeAndExit() {
        await this.store.saveAll?.();
        process.exit();
    }
}