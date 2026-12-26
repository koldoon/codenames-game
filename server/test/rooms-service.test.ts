import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { ErrorCode } from '../src/api/api_error';
import { PlayerType } from '../src/api/player_type';
import { Side } from '../src/model/agent_side';
import { GameEventKind } from '../src/model/game_log_item';
import { Room } from '../src/model/room';
import { DictionariesService } from '../src/app/service/dictionaries_service';
import { InMemoryRoomStore } from '../src/app/service/room_store';
import { RoomsService } from '../src/app/service/rooms_service';
import { FIXTURES_DICTIONARIES } from './helpers/test-app';
import { mockMathRandomQueue } from './helpers/random';

interface Services {
    rooms: RoomsService;
    store: InMemoryRoomStore;
    tmpFile: string;
}

async function createServices(): Promise<Services> {
    const dictionaries = new DictionariesService(FIXTURES_DICTIONARIES);
    await dictionaries.init();

    const tmpFile = path.join(
        os.tmpdir(),
        `codenames-rooms-test-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}.json`);
    const store = new InMemoryRoomStore(tmpFile);
    const rooms = new RoomsService(dictionaries, store);

    return { rooms, store, tmpFile };
}

function cleanup(services: Services) {
    try {
        fs.unlinkSync(services.tmpFile);
    }
    catch (e) {
        // файла нет — нормальное состояние теста
    }
}

describe('RoomsService: жизненный цикл комнаты', () => {
    let services: Services;

    beforeEach(async () => { services = await createServices(); });
    afterEach(() => cleanup(services));

    test('createRoom: комната + первый раунд', async () => {
        const room = await services.rooms.createRoom(0);

        expect(room.id).toMatch(/^[\w]+$/);
        expect(room.dictionaryId).toBe(0);
        expect(room.gamesInRoom).toBe(1);
        expect(room.currentGame).not.toBeNull();
        expect(room.currentGame!.indexInRoom).toBe(1);
        expect(room.currentGame!.board).toHaveLength(25);
        expect(room.currentGame!.move.isInited).toBe(false);

        const stored = await services.store.get(room.id);
        expect(stored).toBe(room);
    });

    test('createRoom(1): доска из второго фикс-словаря', async () => {
        const room = await services.rooms.createRoom(1);

        const betaDoc = <any>yaml.load(
            fs.readFileSync(path.join(FIXTURES_DICTIONARIES, '2-beta.yaml'), 'utf8'));
        const betaWords = new Set<string>(String(betaDoc.words).split(/[\s;,]+/).filter(Boolean));

        for (const card of room.currentGame!.board) {
            expect(betaWords.has(card.name)).toBe(true);
        }
    });

    test('getRoom: неизвестная комната → 404 RoomNotFound', async () => {
        await expect(services.rooms.getRoom('nope')).rejects.toMatchObject({
            statusCode: 404,
            code: ErrorCode.RoomNotFound
        });
    });

    test('joinRoom/leaveRoom: сессии и событие playersChanged$', async () => {
        const room = await services.rooms.createRoom(0);

        // снимок числа игроков на момент каждого эмита (Room мутабельный)
        const emissions: number[] = [];
        services.rooms.playersChanged$.subscribe(() => emissions.push(room.players.length));

        await services.rooms.joinRoom(room.id, { socketId: 's1', playerType: PlayerType.Spymaster, joinedAt: 1 });
        await services.rooms.joinRoom(room.id, { socketId: 's2', playerType: PlayerType.Regular, joinedAt: 2 });
        expect(room.players).toHaveLength(2);

        // повторный join того же сокета заменяет сессию (resync-safe), а не дублирует
        await services.rooms.joinRoom(room.id, { socketId: 's1', playerType: PlayerType.Regular, joinedAt: 3 });
        expect(room.players).toHaveLength(2);
        expect(room.players.find(p => p.socketId === 's1')!.playerType).toBe(PlayerType.Regular);

        await services.rooms.leaveRoom(room.id, 's2');
        expect(room.players).toHaveLength(1);
        expect(room.players[0].socketId).toBe('s1');

        // по событию на каждую операцию: join, join, replace, leave
        expect(emissions).toEqual([1, 2, 2, 1]);
    });

    test('leaveRoom неизвестной комнаты → null, без ошибки', async () => {
        expect(await services.rooms.leaveRoom('nope', 's1')).toBeNull();
    });

    test('getRoomState: форма и значения', async () => {
        const room = await services.rooms.createRoom(0);
        await services.rooms.joinRoom(room.id, { socketId: 's1', playerType: PlayerType.Regular, joinedAt: 1 });

        expect(services.rooms.getRoomState(room)).toEqual({
            playersCount: 1,
            gamesInRoom: 1,
            isFinished: false
        });
    });
});

describe('RoomsService: раунды', () => {
    let services: Services;

    beforeEach(async () => { services = await createServices(); });
    afterEach(() => cleanup(services));

    test('startNextGame во время игры → GameNotFinished', async () => {
        const room = await services.rooms.createRoom(0);
        await expect(services.rooms.startNextGame(room.id)).rejects.toMatchObject({
            statusCode: 400,
            code: ErrorCode.GameNotFinished
        });
    });

    test('завершённый раунд → startNextGame: новый раунд, история, событие', async () => {
        const room = await services.rooms.createRoom(0);
        const firstGameId = room.currentGame!.id;

        // быстро завершаем раунд: шифровка + убийца
        const restore = mockMathRandomQueue([0.9]);
        try {
            room.currentGame!.commitHint('СЛОВО', 5);
            room.currentGame!.uncoverAgent(
                room.currentGame!.board.findIndex(c => c.side === Side.ASSASSIN));
        }
        finally {
            restore();
        }
        expect(room.currentGame!.isFinished).toBe(true);

        const started: any[] = [];
        services.rooms.gameStarted$.subscribe(v => started.push(v));

        const updated = await services.rooms.startNextGame(room.id);

        expect(updated.gamesInRoom).toBe(2);
        expect(updated.currentGame!.id).not.toBe(firstGameId);
        expect(updated.currentGame!.indexInRoom).toBe(2);
        expect(started).toHaveLength(1);
        expect(started[0].room).toBe(updated);

        // история: завершённый раунд записан
        expect(updated.gamesHistory).toHaveLength(1);
        expect(updated.gamesHistory[0]).toMatchObject({ id: firstGameId, gamesInRoom: 1 });
        expect(typeof updated.gamesHistory[0].finishedAt).toBe('number');
    });

    test('startNextGame неизвестной комнаты → RoomNotFound', async () => {
        await expect(services.rooms.startNextGame('nope')).rejects.toMatchObject({
            code: ErrorCode.RoomNotFound
        });
    });
});

describe('RoomsService: игровые действия', () => {
    let services: Services;

    beforeEach(async () => { services = await createServices(); });
    afterEach(() => cleanup(services));

    async function roomWithHint() {
        const room = await services.rooms.createRoom(0);
        const restore = mockMathRandomQueue([0.9]);   // стартовая RED
        try {
            await services.rooms.commitCode(room.id, 'ЯКОРЬ 3');
        }
        finally {
            restore();
        }
        return { room, restore };
    }

    test('uncoverAgent: неизвестная комната / агент → соответствующие коды', async () => {
        await expect(services.rooms.uncoverAgent('nope', 0)).rejects.toMatchObject({
            code: ErrorCode.RoomNotFound
        });

        const { room } = await roomWithHint();
        await expect(services.rooms.uncoverAgent(room.id, 99)).rejects.toMatchObject({
            code: ErrorCode.AgentNotFound
        });
    });

    test('uncoverAgent до шифровки → UncoverNotAllowed', async () => {
        const room = await services.rooms.createRoom(0);
        await expect(services.rooms.uncoverAgent(room.id, 0)).rejects.toMatchObject({
            statusCode: 400,
            code: ErrorCode.UncoverNotAllowed
        });
    });

    test('uncoverAgent: событие в gameEvents$, раскрытие на доске', async () => {
        const { room } = await roomWithHint();
        const events: any[] = [];
        services.rooms.gameEvents$.subscribe(v => events.push(v));

        const idx = room.currentGame!.board.findIndex(c => c.side === Side.RED);
        const agent = await services.rooms.uncoverAgent(room.id, idx);

        expect(agent).toMatchObject({ index: idx, side: Side.RED, uncovered: true });
        expect(room.currentGame!.board[idx].uncovered).toBe(true);
        expect(events).toHaveLength(1);
        expect(events[0].room).toBe(room);
        expect(events[0].event.kind).toBe(GameEventKind.AgentUncovered);
    });

    test('commitCode: парсинг «слово число»', async () => {
        const room = await services.rooms.createRoom(0);
        const move = await services.rooms.commitCode(room.id, 'ЯКОРЬ 3');
        expect(move).toMatchObject({ hint: 'ЯКОРЬ', count: 4, isInited: true });
    });

    test('commitCode: пустое сообщение → WrongSpymasterHint', async () => {
        const room = await services.rooms.createRoom(0);
        await expect(services.rooms.commitCode(room.id, '   ')).rejects.toMatchObject({
            statusCode: 400,
            code: ErrorCode.WrongSpymasterHint
        });
    });

    test('commitCode: число вне диапазона → 400 без game-кода', async () => {
        const room = await services.rooms.createRoom(0);
        await expect(services.rooms.commitCode(room.id, 'СЛОВО 99')).rejects.toMatchObject({
            statusCode: 400
        });
    });

    test('завершение игры: totalGamesPlayed++ и запись в историю', async () => {
        const { room } = await roomWithHint();
        expect(services.rooms.totalGamesPlayed).toBe(0);

        const idx = room.currentGame!.board.findIndex(c => c.side === Side.ASSASSIN);
        await services.rooms.uncoverAgent(room.id, idx);

        expect(room.currentGame!.isFinished).toBe(true);
        expect(services.rooms.totalGamesPlayed).toBe(1);
        expect(room.gamesHistory).toHaveLength(1);
    });

    test('commitCode в завершённой игре → GameIsFinished', async () => {
        const { room } = await roomWithHint();
        await services.rooms.uncoverAgent(
            room.id,
            room.currentGame!.board.findIndex(c => c.side === Side.ASSASSIN));

        await expect(services.rooms.commitCode(room.id, 'ЕЩЁ 1')).rejects.toMatchObject({
            code: ErrorCode.GameIsFinished
        });
    });
});

describe('RoomsService: статус и роли', () => {
    let services: Services;

    beforeEach(async () => { services = await createServices(); });
    afterEach(() => cleanup(services));

    test('getGameStatus: капитан видит все стороны, рядовой — только UNKNOWN', async () => {
        const room = await services.rooms.createRoom(0);
        const idx = room.currentGame!.board.findIndex(c => c.side === Side.ASSASSIN);
        await services.rooms.commitCode(room.id, 'СЛОВО 3');
        await services.rooms.uncoverAgent(room.id, idx);

        const spyStatus = services.rooms.getGameStatus(room, PlayerType.Spymaster);
        const regStatus = services.rooms.getGameStatus(room, PlayerType.Regular);

        // капитан: реальные стороны всех, у раскрытой — uncovered
        expect(spyStatus.board.every(c => c.side !== Side.UNKNOWN)).toBe(true);
        expect(spyStatus.board[idx].side).toBe(Side.ASSASSIN);
        expect(spyStatus.board[idx].uncovered).toBe(true);

        // рядовой: сторона только у раскрытой, у остальных UNKNOWN, uncovered не сериализуется
        expect(regStatus.board[idx].side).toBe(Side.ASSASSIN);
        expect(regStatus.board.filter((c, i) => i !== idx && c.side !== Side.UNKNOWN)).toHaveLength(0);
        expect((<any>regStatus.board[0]).uncovered).toBeUndefined();

        // общая часть статуса
        expect(spyStatus.gameInRoom).toBe(1);
        expect(spyStatus.id).toBe(room.currentGame!.id);
        expect(spyStatus.isFinished).toBe(true);
        expect(spyStatus.log).toBe(room.currentGame!.events);
    });

    test('getGameStatus без активного раунда → NoActiveGame', () => {
        const emptyRoom = new Room();
        expect(() => services.rooms.getGameStatus(emptyRoom, PlayerType.Regular))
            .toThrowError(/No active game/);
    });
});

describe('RoomsService: очистка неактивных комнат', () => {
    let services: Services;

    beforeEach(async () => { services = await createServices(); });
    afterEach(() => cleanup(services));

    test('listStale находит комнату по lastActivityAt', async () => {
        const fresh = await services.rooms.createRoom(0);
        const old = await services.rooms.createRoom(0);
        old.lastActivityAt = Date.now() - 2 * 60 * 60 * 1000;   // 2 часа назад

        const stale = await services.store.listStale(60 * 60 * 1000);
        expect(stale).toHaveLength(1);
        expect(stale[0].id).toBe(old.id);

        await services.store.delete(old.id);
        expect(await services.store.get(old.id)).toBeNull();
        expect(await services.store.get(fresh.id)).toBe(fresh);
    });
});