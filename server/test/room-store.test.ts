import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PlayerType } from '../src/api/player_type';
import { Side } from '../src/model/agent_side';
import { GameEventKind } from '../src/model/game_log_item';
import { GameModel } from '../src/model/game_model';
import { Room } from '../src/model/room';
import { DictionariesService } from '../src/app/service/dictionaries_service';
import { InMemoryRoomStore } from '../src/app/service/room_store';
import { RoomsService } from '../src/app/service/rooms_service';
import { FIXTURES_DICTIONARIES } from './helpers/test-app';
import { installSeededRandom } from './helpers/random';

/**
 * Персистентность итерации 1: rooms.json (SIGTERM-снапшот → рестарт →
 * комната восстанавливается и остаётся играбельной).
 * Проверяет шов RoomStore: saveAll/loadAll + восстановление GameModel
 * через serialization.extract.
 */

function tmpFile(): string {
    return path.join(
        os.tmpdir(),
        `codenames-store-test-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}.json`);
}

async function createDictionaries(): Promise<DictionariesService> {
    const dictionaries = new DictionariesService(FIXTURES_DICTIONARIES);
    await dictionaries.init();
    return dictionaries;
}

describe('InMemoryRoomStore: rooms.json round-trip', () => {
    let file: string;

    beforeEach(() => { file = tmpFile(); });
    afterEach(() => {
        try { fs.unlinkSync(file); } catch (e) { /* нет файла — норм */ }
    });

    test('saveAll → loadAll: комната восстанавливается и играбельна', async () => {
        const dictionaries = await createDictionaries();

        // «первый сервер»: комната с ходом игры
        const store1 = new InMemoryRoomStore(file);
        const rooms1 = new RoomsService(dictionaries, store1);

        const restore = installSeededRandom(777);
        let roomId: string;
        let boardSnapshot: Array<{ name: string; side: Side; uncovered: boolean }>;
        try {
            const room = await rooms1.createRoom(0);
            roomId = room.id;
            await rooms1.joinRoom(roomId, { socketId: 's1', playerType: PlayerType.Spymaster, joinedAt: 1 });
            await rooms1.commitCode(roomId, 'ЯКОРЬ 3');
            const idx = room.currentGame!.board.findIndex(c => c.side === room.currentGame!.move.side);
            await rooms1.uncoverAgent(roomId, idx);

            boardSnapshot = room.currentGame!.board.map(c => ({
                name: c.name, side: c.side, uncovered: c.uncovered
            }));
        }
        finally {
            restore();
        }

        await store1.saveAll();
        expect(fs.existsSync(file)).toBe(true);

        // «второй сервер»: новый store + новый сервис поверх того же файла
        const store2 = new InMemoryRoomStore(file);
        await store2.loadAll();

        const restored = await store2.get(roomId);
        expect(restored).not.toBeNull();
        expect(restored!.id).toBe(roomId);
        expect(restored!.dictionaryId).toBe(0);
        expect(restored!.gamesInRoom).toBe(1);

        // currentGame — настоящий GameModel (восстановлен через extract)
        expect(restored!.currentGame).toBeInstanceOf(GameModel);
        const game = restored!.currentGame!;
        expect(game.board).toHaveLength(25);
        expect(game.board.map(c => ({ name: c.name, side: c.side, uncovered: c.uncovered })))
            .toEqual(boardSnapshot);
        expect(game.move.hint).toBe('ЯКОРЬ');
        expect(game.move.isInited).toBe(true);
        expect(game.events.map(e => e.kind)).toContain(GameEventKind.AgentUncovered);
        // 9+8=17 командных, минус одна раскрытая карточка ходящей стороны
        expect(game.redLeft + game.blueLeft).toBe(16);
        expect(game.indexInRoom).toBe(1);
        expect(game.lastModified instanceof Date).toBe(true);

        // presence НЕ хранится в снапшоте
        expect(restored!.players).toHaveLength(0);

        // комната играбельна: шифровка и статус работают через новый сервис
        const rooms2 = new RoomsService(dictionaries, store2);
        const move = await rooms2.commitCode(roomId, 'ФИНИШ 2');
        expect(move.hint).toBe('ФИНИШ');
        expect(rooms2.getGameStatus(restored!, PlayerType.Spymaster).board).toHaveLength(25);
    });

    test('повреждённый файл → loadAll не бросает, комнат нет', async () => {
        fs.writeFileSync(file, '{ это не json');

        const store = new InMemoryRoomStore(file);
        await expect(store.loadAll()).resolves.toBeUndefined();
        expect(await store.get('anything')).toBeNull();
    });

    test('файла нет → loadAll no-op', async () => {
        const store = new InMemoryRoomStore(file);
        await expect(store.loadAll()).resolves.toBeUndefined();
        expect(await store.get('anything')).toBeNull();
    });

    test('saveAll без комнат → пустой массив в файле', async () => {
        const store = new InMemoryRoomStore(file);
        await store.saveAll();

        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        expect(data).toEqual([]);
    });

    test('delete removes the room from the store', async () => {
        const dictionaries = await createDictionaries();
        const store = new InMemoryRoomStore(file);
        const rooms = new RoomsService(dictionaries, store);

        const room = await rooms.createRoom(0);
        expect(await store.get(room.id)).not.toBeNull();

        await store.delete(room.id);
        expect(await store.get(room.id)).toBeNull();
    });
});

describe('RoomsService: завершённый раунд попадает в gamesHistory и счётчик', () => {
    test('история раундов переживает round-trip', async () => {
        const file = tmpFile();
        try {
            const dictionaries = await createDictionaries();
            const store = new InMemoryRoomStore(file);
            const rooms = new RoomsService(dictionaries, store);

            const restore = installSeededRandom(4242);
            let roomId: string;
            try {
                const room = await rooms.createRoom(0);
                roomId = room.id;
                await rooms.commitCode(roomId, 'СЛОВО 3');
                await rooms.uncoverAgent(
                    roomId,
                    room.currentGame!.board.findIndex(c => c.side === Side.ASSASSIN));
                expect(room.currentGame!.isFinished).toBe(true);

                const updated = await rooms.startNextGame(roomId);
                expect(updated.gamesInRoom).toBe(2);
                expect(updated.gamesHistory).toHaveLength(1);
            }
            finally {
                restore();
            }

            await store.saveAll();

            const store2 = new InMemoryRoomStore(file);
            await store2.loadAll();
            const restored = <Room>await store2.get(roomId);
            expect(restored.gamesInRoom).toBe(2);
            expect(restored.gamesHistory).toHaveLength(1);
            expect(restored.gamesHistory[0].gamesInRoom).toBe(1);
            expect(restored.currentGame!.indexInRoom).toBe(2);
            expect(restored.currentGame!.board).toHaveLength(25);
        }
        finally {
            try { fs.unlinkSync(file); } catch (e) { /* нет файла */ }
        }
    });
});