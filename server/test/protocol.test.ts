import * as fs from 'fs';
import * as path from 'path';
import { hasGameFinishedEvent, runFullGameScenario } from './helpers/full-game-scenario';
import { installSeededRandom } from './helpers/random';
import { startTestApp, TestApp } from './helpers/test-app';

/**
 * Golden-тест wire-протокола socket.io.
 *
 * Проигрывает полный сценарий игры (helpers/full-game-scenario.ts) с тем же
 * сидом случайности, что и при записи, и сверяет КАЖДЫЙ ack/push с эталоном
 * test/fixtures/protocol/full-game.json: имена событий, состав полей,
 * значения enum'ов, порядок push'ей, форма ack-конверта.
 *
 * Любое непроизвольное изменение протокола (переименование события,
 * перестановка полей-enum'ов, потеря поля в push, сбой конверта) ломает тест.
 *
 * Перезапись эталона: `npm run test:record` — только осознанно,
 * как часть изменения протокола (см. docs/technical/16-rooms-and-socketio.md).
 */

const GOLDEN_FILE = path.join(__dirname, 'fixtures/protocol/full-game.json');

interface Golden {
    seed: number;
    steps: Array<{ name: string; kind: string; event?: string; payload: any }>;
}

function loadGolden(): Golden {
    expect(fs.existsSync(GOLDEN_FILE)).toBe(true);
    return JSON.parse(fs.readFileSync(GOLDEN_FILE, 'utf8'));
}

describe('socket.io protocol (golden)', () => {
    let app: TestApp;

    beforeAll(async () => {
        app = await startTestApp();
    }, 60000);

    afterAll(async () => {
        await app.stop();
    });

    test('полная игра совпадает с эталоном шаг за шагом', async () => {
        const golden = loadGolden();

        const restore = installSeededRandom(golden.seed);
        let steps;
        try {
            steps = await runFullGameScenario(app.url);
        }
        finally {
            restore();
        }

        expect(steps.map(s => s.name)).toEqual(golden.steps.map(s => s.name));

        for (let i = 0; i < golden.steps.length; i++) {
            const expected = golden.steps[i];
            const actual = steps[i];

            expect({ name: actual.name, kind: actual.kind, event: actual.event })
                .toEqual({ name: expected.name, kind: expected.kind, event: expected.event });
            expect(actual.payload).toEqual(expected.payload);
        }

        // контроль полноты сценария: игра действительно завершилась
        expect(hasGameFinishedEvent(steps)).toBe(true);
    }, 60000);

    test('эталон содержит ключевые точки протокола', () => {
        const golden = loadGolden();
        const names = golden.steps.map(s => s.name);

        // создание/вход обеих ролей, оба транспорта, шифровка, вскрытие,
        // ошибка, завершение, новый раунд, уход, resync
        for (const required of [
            'cap:room:create',
            'cap:room:join',
            'reg:room:join',
            'cap:game:hint',
            'reg:game:uncover',
            'reg:game:uncover:duplicate',
            'reg:game:uncover:assassin',
            'cap:room:new-game',
            'cap:room:state:left',
            'resync:room:join'
        ]) {
            expect(names).toContain(required);
        }
    });
});