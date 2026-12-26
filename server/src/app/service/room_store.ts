import * as fs from 'fs';
import { bindClass } from '../../core/bind_class';
import { Logecom } from '../../core/logecom/logecom';
import { serialization } from '../../core/serialization';
import { Room, RoomGameRecord } from '../../model/room';
import { GameModel } from '../../model/game_model';
import extract = serialization.extract;

/**
 * Persistence seam for rooms (docs/technical/16-rooms-and-socketio.md, §16.6).
 *
 * Iteration 1: InMemoryRoomStore (Map + rooms.json snapshot).
 * Iteration 2: MongoRoomStore — the gateway and RoomsService only talk
 * to this interface, so the storage backend stays interchangeable.
 *
 * Player sessions (presence) are runtime-only and are never stored.
 */
export interface RoomStore {
    get(roomId: string): Promise<Room | null>;
    save(room: Room): Promise<void>;
    delete(roomId: string): Promise<void>;

    /** Rooms untouched for longer than "olderThanMs" (for the cleanup cycle) */
    listStale(olderThanMs: number): Promise<Room[]>;

    /** In-memory store only: snapshot all rooms to disk (SIGTERM/SIGINT) */
    saveAll?(): Promise<void>;

    /** In-memory store only: restore rooms from disk on startup */
    loadAll?(): Promise<void>;
}

export class InMemoryRoomStore implements RoomStore {
    private readonly logger = Logecom.createLogger(InMemoryRoomStore.name);
    private rooms = new Map<string, Room>();

    constructor(private readonly file: string) {
        bindClass(this);
    }

    async get(roomId: string): Promise<Room | null> {
        return this.rooms.get(roomId) || null;
    }

    async save(room: Room): Promise<void> {
        this.rooms.set(room.id, room);
    }

    async delete(roomId: string): Promise<void> {
        this.rooms.delete(roomId);
    }

    async listStale(olderThanMs: number): Promise<Room[]> {
        const now = Date.now();
        return [...this.rooms.values()]
            .filter(room => now - room.lastActivityAt > olderThanMs);
    }

    async saveAll(): Promise<void> {
        try {
            const rooms = [...this.rooms.values()].map(room => ({
                id: room.id,
                dictionaryId: room.dictionaryId,
                createdAt: room.createdAt,
                lastActivityAt: room.lastActivityAt,
                currentGame: room.currentGame,
                gamesHistory: room.gamesHistory,
                gamesInRoom: room.gamesInRoom
            }));

            fs.writeFileSync(this.file, JSON.stringify(rooms));
            this.logger.warn('Storing rooms state:', rooms.length, 'room(s) ->', this.file);
        }
        catch (e) {
            this.logger.error('Unable to store rooms data', e);
        }
    }

    async loadAll(): Promise<void> {
        this.logger.warn('Looking for rooms to restore in', this.file);
        if (!fs.existsSync(this.file))
            return;

        try {
            const roomsData = <StoredRoom[]>JSON.parse(fs.readFileSync(this.file).toString('utf8'));

            for (const roomObj of roomsData) {
                const room = new Room();
                room.id = roomObj.id;
                room.dictionaryId = roomObj.dictionaryId || 0;
                room.createdAt = roomObj.createdAt || Date.now();
                room.lastActivityAt = roomObj.lastActivityAt || Date.now();
                room.gamesInRoom = roomObj.gamesInRoom || 0;
                room.gamesHistory = <RoomGameRecord[]>roomObj.gamesHistory || [];

                if (roomObj.currentGame)
                    room.currentGame = extract(new GameModel(), roomObj.currentGame);

                this.rooms.set(room.id, room);
            }

            this.logger.warn('  - rooms.json: Restored', this.rooms.size, 'room(s)');
        }
        catch (e) {
            this.logger.warn('Unable to restore rooms data.', e);
        }
    }
}

/** Plain shape of a room as stored in rooms.json (no player sessions) */
interface StoredRoom {
    id: string;
    dictionaryId: number;
    createdAt: number;
    lastActivityAt: number;
    currentGame: GameModel;
    gamesHistory: RoomGameRecord[];
    gamesInRoom: number;
}