import * as http from 'http';
import { Server, Socket } from 'socket.io';
import { Ack, ackFail, ackOk } from '../../api/io/ack';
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
    RoomNewGameResponse
} from '../../api/io/room_messages';
import { PlayerType } from '../../api/player_type';
import { bindClass } from '../../core/bind_class';
import { Logecom } from '../../core/logecom/logecom';
import { OnApplicationInit } from '../../core/on_application_init';
import { Room } from '../../model/room';
import { RoomsService } from './rooms_service';

type AckFn<T> = (response: Ack<T>) => void;

/**
 * Socket.io gateway: the only realtime transport of the game.
 *
 * Replaces the old express-ws + ws gateway with its hand-rolled
 * fail-safe (retry loop, ping cycle, JoinGame chain redirects).
 * socket.io provides heartbeat, reconnection and polling fallback
 * natively; the client resyncs state by re-sending "room:join".
 *
 * See docs/technical/16-rooms-and-socketio.md (§16.4 protocol).
 */
export class RoomsGateway implements OnApplicationInit {
    private readonly logger = Logecom.createLogger(RoomsGateway.name);

    io!: Server;
    clientsCount = 0;

    /** socketId -> roomId the socket has joined (for disconnect cleanup) */
    private socketRooms = new Map<string, string>();

    constructor(
        private httpServer: http.Server,
        private roomsService: RoomsService) {
        bindClass(this);
    }

    async init() {
        this.io = new Server(this.httpServer, {
            // The client library is bundled with the frontend,
            // so there is no need to serve socket.io.js from the server
            serveClient: false,
            pingInterval: 25000,
            pingTimeout: 20000,
            transports: ['websocket', 'polling']
        });

        this.io.on('connection', this.onConnection);
        this.bindToRoomsEvents();
    }

    // ----------------------------------------------------------------------------
    // Connection lifecycle
    // ----------------------------------------------------------------------------

    private onConnection(socket: Socket) {
        this.clientsCount++;
        this.logger.log('Client connected:', socket.id, '| total', this.clientsCount);

        socket.on(IoEvent.RoomCreate, (req: RoomCreateRequest, ack: AckFn<RoomCreateResponse>) =>
            this.onCreateRoom(req, ack));
        socket.on(IoEvent.RoomJoin, (req: RoomJoinRequest, ack: AckFn<RoomJoinResponse>) =>
            this.onJoinRoom(socket, req, ack));
        socket.on(IoEvent.RoomNewGame, (req: RoomNewGameRequest, ack: AckFn<RoomNewGameResponse>) =>
            this.onNewGame(socket, req, ack));
        socket.on(IoEvent.GameUncover, (req: GameUncoverRequest, ack: AckFn<GameUncoverResponse>) =>
            this.onUncover(req, ack));
        socket.on(IoEvent.GameHint, (req: GameHintRequest, ack: AckFn<GameHintResponse>) =>
            this.onHint(req, ack));

        socket.on('disconnect', () => this.onDisconnect(socket));
    }

    private async onDisconnect(socket: Socket) {
        this.clientsCount--;

        const roomId = this.socketRooms.get(socket.id);
        this.socketRooms.delete(socket.id);

        if (roomId) {
            socket.leave(this.roomChannel(roomId));
            await this.roomsService.leaveRoom(roomId, socket.id);
        }

        this.logger.log('Client disconnected:', socket.id, '| total', this.clientsCount);
    }

    // ----------------------------------------------------------------------------
    // Request handlers (every one answers with an Ack envelope)
    // ----------------------------------------------------------------------------

    private async onCreateRoom(req: RoomCreateRequest, ack: AckFn<RoomCreateResponse>) {
        try {
            const room = await this.roomsService.createRoom(req?.dictIndex ?? 0);
            ack(ackOk({ roomId: room.id }));
        }
        catch (e) {
            ack(ackFailFrom(e));
        }
    }

    private async onJoinRoom(socket: Socket, req: RoomJoinRequest, ack: AckFn<RoomJoinResponse>) {
        try {
            const playerType = req?.playerType == PlayerType.Spymaster
                ? PlayerType.Spymaster
                : PlayerType.Regular;

            const room = await this.roomsService.joinRoom(req?.roomId, {
                socketId: socket.id,
                playerType,
                joinedAt: Date.now()
            });

            this.attachSocketToRoom(socket, room);

            ack(ackOk({
                roomState: this.roomsService.getRoomState(room),
                gameStatus: this.roomsService.getGameStatus(room, playerType)
            }));
        }
        catch (e) {
            ack(ackFailFrom(e));
        }
    }

    private async onNewGame(socket: Socket, req: RoomNewGameRequest, ack: AckFn<RoomNewGameResponse>) {
        try {
            const room = await this.roomsService.startNextGame(req?.roomId);

            // The new round is also pushed to every room member via gameStarted$;
            // the ack confirms the request and carries the requester's own status.
            ack(ackOk({
                gameStatus: this.roomsService.getGameStatus(room, this.getPlayerType(room, socket.id))
            }));
        }
        catch (e) {
            ack(ackFailFrom(e));
        }
    }

    private async onUncover(req: GameUncoverRequest, ack: AckFn<GameUncoverResponse>) {
        try {
            const agent = await this.roomsService.uncoverAgent(req?.roomId, Number(req?.index));
            ack(ackOk({ agent }));
        }
        catch (e) {
            ack(ackFailFrom(e));
        }
    }

    private async onHint(req: GameHintRequest, ack: AckFn<GameHintResponse>) {
        try {
            const move = await this.roomsService.commitCode(req?.roomId, String(req?.message ?? ''));
            ack(ackOk({ move }));
        }
        catch (e) {
            ack(ackFailFrom(e));
        }
    }

    // ----------------------------------------------------------------------------
    // Rooms events -> socket.io pushes
    // ----------------------------------------------------------------------------

    private bindToRoomsEvents() {
        this.roomsService.gameEvents$.subscribe(({ room, event }) => {
            const game = room.currentGame;
            if (!game)
                return;

            const push: GameEventPush = {
                event,
                move: game.move,
                blueLeft: game.blueLeft,
                redLeft: game.redLeft
            };
            this.io.to(this.roomChannel(room.id)).emit(IoEvent.GameEvent, push);
        });

        this.roomsService.playersChanged$.subscribe(room => {
            this.io.to(this.roomChannel(room.id))
                .emit(IoEvent.RoomState, this.roomsService.getRoomState(room));
        });

        this.roomsService.gameStarted$.subscribe(({ room }) => {
            // Board visibility is role-aware, so the status is sent
            // to every member socket individually
            for (const session of room.players) {
                const socket = this.io.sockets.sockets.get(session.socketId);
                if (!socket)
                    continue;

                const push: GameStartedPush = {
                    gameStatus: this.roomsService.getGameStatus(room, session.playerType)
                };
                socket.emit(IoEvent.GameStarted, push);
            }
        });
    }

    // ----------------------------------------------------------------------------
    // Helpers
    // ----------------------------------------------------------------------------

    /**
     * Moves the socket into the room channel, dropping the previous one
     * (a browser tab can navigate from one room to another without reload).
     */
    private attachSocketToRoom(socket: Socket, room: Room) {
        const previousRoomId = this.socketRooms.get(socket.id);
        if (previousRoomId && previousRoomId != room.id) {
            socket.leave(this.roomChannel(previousRoomId));
            this.roomsService.leaveRoom(previousRoomId, socket.id).catch(() => { });
        }

        this.socketRooms.set(socket.id, room.id);
        socket.join(this.roomChannel(room.id));
    }

    private getPlayerType(room: Room, socketId: string): PlayerType {
        const session = room.players.find(value => value.socketId == socketId);
        return session ? session.playerType : PlayerType.Regular;
    }

    private roomChannel(roomId: string) {
        return `room:${roomId}`;
    }
}

/**
 * Maps a thrown error (http-errors with optional game ErrorCode in ".code")
 * into the ack error envelope.
 */
const gatewayLogger = Logecom.createLogger(RoomsGateway.name);

function ackFailFrom(e: any): Ack<never> {
    const code = e && e.code != null ? Number(e.code) : (e && e.statusCode) || 500;
    const message = e && e.message ? String(e.message) : 'Unknown error';

    if (code != 500)
        gatewayLogger.warn('Request failed:', code, message);

    return ackFail(code, message);
}