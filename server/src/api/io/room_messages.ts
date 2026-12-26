import { GameStatus } from '../game_status';
import { PlayerType } from '../player_type';
import { Agent } from '../../model/agent';
import { GameEvent } from '../../model/game_log_item';
import { GameMove } from '../../model/game_move';

/**
 * Single source of truth for socket.io event names,
 * shared by server (RoomsGateway) and frontend (RoomService).
 */
export const IoEvent = {
    // Client -> Server (every one expects an Ack callback)
    RoomCreate: 'room:create',
    RoomJoin: 'room:join',
    RoomNewGame: 'room:new-game',
    GameUncover: 'game:uncover',
    GameHint: 'game:hint',

    // Server -> Client pushes
    RoomState: 'room:state',
    GameStarted: 'game:started',
    GameEvent: 'game:event'
};

// ----------------------------------------------------------------------------
// Client -> Server request payloads
// ----------------------------------------------------------------------------

export interface RoomCreateRequest {
    dictIndex?: number;
}

export interface RoomCreateResponse {
    roomId: string;
}

export interface RoomJoinRequest {
    roomId: string;
    playerType: PlayerType;
}

export interface RoomState {
    playersCount: number;
    gamesInRoom: number;
    isFinished: boolean;
}

/**
 * Full state snapshot: this is also the resync payload after a reconnect —
 * the client re-sends "room:join" and rebuilds its state from this answer.
 */
export interface RoomJoinResponse {
    roomState: RoomState;
    gameStatus: GameStatus;
}

export interface RoomNewGameRequest {
    roomId: string;
    /** Optional: override the room dictionary for the next round */
    dictIndex?: number;
}

export interface RoomNewGameResponse {
    gameStatus: GameStatus;
}

export interface GameUncoverRequest {
    roomId: string;
    index: number;
}

export interface GameUncoverResponse {
    agent: Agent;
}

export interface GameHintRequest {
    roomId: string;
    message: string;
}

export interface GameHintResponse {
    move: GameMove;
}

// ----------------------------------------------------------------------------
// Server -> Client pushes
// ----------------------------------------------------------------------------

export interface RoomStatePush extends RoomState { }

export interface GameStartedPush {
    /** Role-aware status: board sides are hidden for regular players */
    gameStatus: GameStatus;
}

export interface GameEventPush {
    event: GameEvent;
    move: GameMove;
    blueLeft: number;
    redLeft: number;
}