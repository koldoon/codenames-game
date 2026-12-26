import { Injectable } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { BehaviorSubject, Subject } from 'rxjs';
import { debounceTime, distinct, tap } from 'rxjs/operators';
// ВАЖНО: импорт через алиас, а не из «socket.io-client» — см. docs/technical/12-development-guide.md:
// верхний уровень node_modules/socket.io-client принадлежит karma (socket.io 2.x, EIO=3),
// приложение использует свою версию 4.5.4 (EIO=4), установленную под именем «socket.io-client-app».
// Версия зафиксирована точно: типы 4.6+ не парсятся TS 3.8 (Angular 9).
import { io, Socket } from 'socket.io-client-app';
import { Ack } from '../../../../server/src/api/io/ack';
import {
    GameEventPush,
    GameHintRequest,
    GameHintResponse,
    GameStartedPush,
    GameUncoverRequest,
    GameUncoverResponse,
    IoEvent,
    RoomCreateRequest,
    RoomCreateResponse,
    RoomJoinRequest,
    RoomJoinResponse,
    RoomNewGameRequest,
    RoomNewGameResponse,
    RoomState
} from '../../../../server/src/api/io/room_messages';
import { GameStatus } from '../../../../server/src/api/game_status';
import { ErrorCode } from '../../../../server/src/api/api_error';
import { PlayerType } from '../../../../server/src/api/player_type';
import { Side } from '../../../../server/src/model/agent_side';
import { GameEventKind } from '../../../../server/src/model/game_log_item';
import { AppRoutingNavigationService } from '../app-routing-navigation.service';

/**
 * Single realtime connection to the server (socket.io).
 *
 * Replaces the old GameService built on rxjs webSocket + REST fallbacks:
 * heartbeat, reconnection and polling fallback are provided by socket.io;
 * after a reconnect the state is resynced by re-sending "room:join"
 * (the server answers with the full snapshot in the ack).
 *
 * See docs/technical/16-rooms-and-socketio.md (§16.4, §16.5).
 */
@Injectable()
export class RoomService {
    roomId: string;
    playerType: PlayerType;
    game = new BehaviorSubject<GameStatus | undefined>(undefined);
    playersCount = new BehaviorSubject(0);

    private isConnected = false;
    private socket: Socket;
    private connected$ = new Subject<void>();
    private disconnected$ = new Subject<void>();

    constructor(
        private navigation: AppRoutingNavigationService,
        private snackBar: MatSnackBar) {

        this.socket = this.createSocket();

        this.socket.on('connect', () => this.connected$.next());
        this.socket.on('disconnect', () => this.disconnected$.next());

        this.connected$
            .pipe(tap(() => this.isConnected = true))
            .subscribe(() => {
                // Resync after (re)connection: the server answers "room:join"
                // with the full state snapshot
                if (this.roomId)
                    this.joinRoom(this.roomId, this.playerType);
            });

        this.disconnected$
            .pipe(
                tap(() => this.isConnected = false),
                debounceTime(2000),
                distinct(() => this.isConnected))
            .subscribe(() => {
                if (!this.isConnected)
                    this.snackBar.open('Плохое соединение!', 'Твою ж мать!', { duration: 5000 });
            });

        this.socket.on(IoEvent.RoomState, (state: RoomState) =>
            this.playersCount.next(state.playersCount));

        this.socket.on(IoEvent.GameStarted, (push: GameStartedPush) =>
            this.game.next(push.gameStatus));

        this.socket.on(IoEvent.GameEvent, (push: GameEventPush) =>
            this.onGameEvent(push));
    }

    /**
     * Socket factory seam for unit tests: subclasses (specs) override this
     * to inject a fake socket instead of a real socket.io connection.
     * Production code never overrides it.
     */
    protected createSocket(): Socket {
        return io({
            transports: ['websocket', 'polling'],
            reconnection: true,
            reconnectionDelay: 2000
        });
    }

    /**
     * Creates a new room and resolves with its id.
     * The caller navigates to the join page; the actual "room:join"
     * happens there (after the player type is chosen).
     */
    createRoom(dictionaryIndex: number): Promise<string> {
        return new Promise<string>((resolve, reject) => {
            const timeout = setTimeout(
                () => reject({ code: 0, message: 'Server is not responding' }),
                10000);

            this.socket.emit(IoEvent.RoomCreate, <RoomCreateRequest> { dictIndex: dictionaryIndex },
                (response: Ack<RoomCreateResponse>) => {
                    clearTimeout(timeout);
                    if (response.ok === false)
                        reject(response.error);
                    else
                        resolve(response.data.roomId);
                });
        });
    }

    /**
     * Joins the room (or resyncs after reconnect).
     * The ack carries the full state: room state + role-aware game status.
     */
    joinRoom(roomId: string, playerType: PlayerType) {
        this.roomId = roomId;
        this.playerType = playerType;

        this.socket.emit(IoEvent.RoomJoin, <RoomJoinRequest> { roomId, playerType },
            (response: Ack<RoomJoinResponse>) => {
                if (response.ok === false) {
                    if (response.error.code === ErrorCode.RoomNotFound)
                        this.navigation.toError(404);
                    else
                        this.snackBar.open('Не получается подключиться к игре', 'Ой!', { duration: 5000 });
                    return;
                }

                this.playersCount.next(response.data.roomState.playersCount);
                this.game.next(response.data.gameStatus);
            });
    }

    /**
     * Starts the next round inside the current room.
     * The new board arrives via the "game:started" push (no navigation).
     */
    startNewGame() {
        if (!this.roomId)
            return;

        this.socket.emit(IoEvent.RoomNewGame, <RoomNewGameRequest> { roomId: this.roomId },
            (response: Ack<RoomNewGameResponse>) => {
                if (response.ok === false) {
                    if (response.error.code === ErrorCode.GameNotFinished)
                        this.snackBar.open('Игра ещё не закончена, коллега!', 'Понятно', { duration: 5000 });
                    else if (response.error.code === ErrorCode.RoomNotFound)
                        this.navigation.toError(404);
                    else
                        this.onUnknownError();
                }
            });
    }

    uncoverAgent(index: number) {
        const game = this.game.value;

        if (!this.roomId || !game || game.board[index].side !== Side.UNKNOWN)
            return;

        this.socket.emit(IoEvent.GameUncover, <GameUncoverRequest> { roomId: this.roomId, index },
            (response: Ack<GameUncoverResponse>) => {
                if (response.ok === false) {
                    if (response.error.code === ErrorCode.UncoverNotAllowed)
                        this.snackBar.open('Не время раскрывать, ждем шифровку из Центра!', 'Так и быть', { duration: 5000 });
                    else
                        this.onUnknownError();
                    return;
                }

                game.board[index] = { ...response.data.agent, uncovered: false };
                this.game.next(game);
            });
    }

    /**
     * Sends the spymaster hint ("word count").
     * Resolves on success; rejects (and shows a snackbar) on validation error,
     * so the caller can keep the input value untouched.
     */
    async sendHint(hint: string) {
        if (!this.roomId)
            return;

        await new Promise<void>((resolve, reject) => {
            this.socket.emit(IoEvent.GameHint, <GameHintRequest> { roomId: this.roomId, message: hint },
                (response: Ack<GameHintResponse>) => {
                    if (response.ok === false) {
                        if (response.error.code === ErrorCode.RoomNotFound) {
                            this.navigation.toError(404);
                            reject(response.error);
                            return;
                        }

                        this.snackBar.open(
                            'Вы что-то не то ввели, коллега! \nПроверьте: нужно ровно ОДНО СЛОВО и через ПРОБЕЛ ЦИФРА от 0 до 9',
                            'Спасибо', {
                                duration: 6000,
                                horizontalPosition: 'start'
                            });
                        reject(response.error);
                    }
                    else {
                        this.snackBar.dismiss();
                        resolve();
                    }
                });
        });
    }

    private onGameEvent(push: GameEventPush) {
        const game = this.game.value;
        if (!game)
            return;

        const event = push.event;
        game.log.push(event);
        game.move = push.move;

        if (event.kind === GameEventKind.AgentUncovered) {
            game.board[event.index] = {
                ...game.board[event.index],
                side: event.side,
                uncovered: this.playerType === PlayerType.Spymaster
            };
        }
        else if (event.kind === GameEventKind.GameFinished) {
            game.isFinished = true;
            this.onGameFinished();
        }

        game.blueLeft = push.blueLeft;
        game.redLeft = push.redLeft;

        this.game.next({ ...game });
    }

    private onGameFinished() {
        this.snackBar.open(
            'Игра завершена. \nНажмите \'Создать игру\' чтобы продолжить в той же компании!',
            'Супер!');
    }

    private onUnknownError() {
        this.snackBar.open(
            'Ошибка: Что-то пошло не так',
            'Тваю ж мать!');
    }
}