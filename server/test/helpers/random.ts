/**
 * Управление Math.random для детерминированных тестов.
 *
 * Игровая логика использует Math.random в трёх местах:
 * первая сторона хода и перемешивание сторон (GameModel + shuffle-array)
 * и генерация id (generate_id). Контроль глобального Math.random делает
 * сценарий полностью детерминированным — это основа golden-фикстур
 * протокола (test/fixtures/protocol).
 *
 * Важно: socket.io на сервере не потребляет Math.random (sid генерируется
 * через crypto.randomBytes — base64id), поэтому последовательность значений
 * стабильна между прогонами.
 */

type Restore = () => void;

/**
 * Очередь значений: первые вызовы возвращают значения очереди,
 * последующие — последнее значение очереди (shuffle с константой
 * тоже детерминирован).
 */
export function mockMathRandomQueue(values: number[]): Restore {
    if (!values.length)
        throw new Error('mockMathRandomQueue: values required');

    let i = 0;
    const spy = jest.spyOn(Math, 'random').mockImplementation(() => {
        const value = values[Math.min(i, values.length - 1)];
        i++;
        return value;
    });

    return () => spy.mockRestore();
}

/**
 * Детерминированный ГПСЧ (xorshift32): один и тот же seed —
 * одна и та же последовательность (доска, id, стороны — всё воспроизводимо).
 */
export function installSeededRandom(seed: number): Restore {
    let state = (seed >>> 0) || 0x9e3779b9;

    const next = () => {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        state >>>= 0;
        return state / 0x100000000;
    };

    const spy = jest.spyOn(Math, 'random').mockImplementation(next);
    return () => spy.mockRestore();
}