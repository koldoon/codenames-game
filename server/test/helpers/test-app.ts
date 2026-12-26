import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { AddressInfo } from 'net';
import { DictionariesService } from '../../src/app/service/dictionaries_service';
import { InMemoryRoomStore } from '../../src/app/service/room_store';
import { RoomsGateway } from '../../src/app/service/rooms_gateway';
import { RoomsService } from '../../src/app/service/rooms_service';

/** Каталог фикстур-словарей (детерминированные наборы слов) */
export const FIXTURES_DICTIONARIES = path.join(__dirname, '../fixtures/dictionaries');

export interface TestApp {
    /** Базовый URL запущенного сервера (127.0.0.1, эфемерный порт) */
    url: string;
    dictionaries: DictionariesService;
    store: InMemoryRoomStore;
    rooms: RoomsService;
    gateway: RoomsGateway;
    stop(): Promise<void>;
}

/**
 * Поднимает серверную часть точно так же, как Application.bootstrap()
 * (те же классы и порядок), но:
 *
 * - словари — из каталога фикстур;
 * - rooms.json — во временный файл (удаляется при stop);
 * - RoomsService.init() НЕ вызывается: без обработчиков SIGINT/SIGTERM,
 *   без cleanup-цикла и без удаления «устаревшего games.json»;
 * - http-сервер на 127.0.0.1 с эфемерным портом (параллельные тесты не конфликтуют).
 */
export async function startTestApp(): Promise<TestApp> {
    const dictionaries = new DictionariesService(FIXTURES_DICTIONARIES);
    await dictionaries.init();

    const roomsFile = path.join(
        os.tmpdir(),
        `codenames-test-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}.json`);
    const store = new InMemoryRoomStore(roomsFile);
    const rooms = new RoomsService(dictionaries, store);

    const server = http.createServer();
    const gateway = new RoomsGateway(server, rooms);
    await gateway.init();

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    return {
        url,
        dictionaries,
        store,
        rooms,
        gateway,

        async stop() {
            await new Promise<void>(resolve => gateway.io.close(() => resolve()));
            if (server.listening) {
                await new Promise<void>(resolve => server.close(() => resolve()));
            }
            try {
                fs.unlinkSync(roomsFile);
            }
            catch (e) {
                // файла нет (не было graceful-сохранения) — это нормально
            }
        }
    };
}