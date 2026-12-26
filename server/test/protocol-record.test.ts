import * as fs from 'fs';
import * as path from 'path';
import { installSeededRandom } from './helpers/random';
import { runFullGameScenario } from './helpers/full-game-scenario';
import { startTestApp } from './helpers/test-app';

/**
 * Запись golden-фикстуры протокола: RECORD_PROTOCOL=1 npm run test:record
 * (или просто `npm run test:record`).
 *
 * Файл: test/fixtures/protocol/full-game.json
 * Перезаписывать ТОЛЬКО осознанно: фикстура — контракт wire-протокола,
 * её изменение должно быть частью коммента, меняющего протокол.
 */

const GOLDEN_SEED = 20261226;
const GOLDEN_FILE = path.join(__dirname, 'fixtures/protocol/full-game.json');

describe('protocol golden recorder', () => {
    test(
        'записать full-game.json',
        async () => {
            if (process.env.RECORD_PROTOCOL !== '1') {
                // основной прогон (npm test) фикстуру не трогает
                return;
            }

            const app = await startTestApp();
            const restore = installSeededRandom(GOLDEN_SEED);
            try {
                const steps = await runFullGameScenario(app.url);

                fs.mkdirSync(path.dirname(GOLDEN_FILE), { recursive: true });
                fs.writeFileSync(
                    GOLDEN_FILE,
                    JSON.stringify({ seed: GOLDEN_SEED, steps }, null, 2) + '\n');
                console.info(`Golden fixture written: ${GOLDEN_FILE} (${steps.length} steps)`);
            }
            finally {
                restore();
                await app.stop();
            }
        },
        60000
    );
});