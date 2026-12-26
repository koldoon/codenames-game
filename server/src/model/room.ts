import { PlayerType } from '../api/player_type';
import { generate_id } from '../core/generate_id';
import { GameModel } from './game_model';
import generateId = generate_id.generateId;

/**
 * A player is a socket session, not a person (iteration 1: anonymous).
 * Presence is runtime-only and is never persisted.
 */
export interface PlayerSession {
    socketId: string;
    playerType: PlayerType;
    joinedAt: number;
}

/**
 * Minimal record of a finished round inside a room.
 * Full board/history of past rounds is not stored (only counters),
 * see docs/technical/16-rooms-and-socketio.md.
 */
export interface RoomGameRecord {
    id: string;
    gamesInRoom: number;
    finishedAt: number;
}

/**
 * Game room: one stable link shared between all players.
 * Rounds inside a room run one after another; the link never changes
 * between rounds (replaces the old "games chain" architecture).
 */
export class Room {
    /**
     * Stable slug — the whole game link. Not "readonly" on purpose:
     * restored from rooms.json on startup (InMemoryRoomStore.loadAll).
     */
    id = generateId(8);

    dictionaryId = 0;
    createdAt = Date.now();

    /** Touched on join/leave/move/event; drives the cleanup cycle */
    lastActivityAt = Date.now();

    /** Runtime-only: connected sockets */
    players: PlayerSession[] = [];

    /** Currently playing round (always present once the room is created) */
    currentGame: GameModel | null = null;

    gamesHistory: RoomGameRecord[] = [];

    /** Counter of rounds in this room (replaces GameModel.gameInChain) */
    gamesInRoom = 0;
}