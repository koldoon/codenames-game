/**
 * Golden-фикстуры протокола socket.io.
 *
 * Идея: сценарий полной игры (helpers/full-game-scenario.ts) исполняется
 * один раз с детерминированной случайностью (helpers/random.ts) и записывается
 * в test/fixtures/protocol/full-game.json (`npm run test:record`). Тест
 * protocol.test.ts проигрывает тот же сценарий и сверяет каждый ack/push
 * с эталоном — любое непроизвольное изменение wire-формата (имена событий,
 * состав полей, enum-значения, порядок push'ей) ломает тест.
 *
 * Волатильные значения (id комнат/игр) маскируются в `<id>` — они
 * детерминированы под сидом, но маскировка защищает фикстуру от
 * косметических изменений генератора id.
 */

const VOLATILE_KEYS = new Set(['roomId', 'id']);

export type Masked = any;

/** Рекурсивная маска волатильных полей. */
export function maskVolatile(value: any): Masked {
    if (Array.isArray(value))
        return value.map(maskVolatile);

    if (value && typeof value === 'object') {
        const out: any = {};
        for (const key of Object.keys(value)) {
            const v = value[key];
            out[key] = VOLATILE_KEYS.has(key) && typeof v === 'string'
                ? '<id>'
                : maskVolatile(v);
        }
        return out;
    }

    return value;
}

/** Один наблюдаемый шаг протокола (ack на запрос или push от сервера). */
export interface ProtocolStep {
    /** Стабильное имя шага в сценарии, например 'cap:room:join' */
    name: string;
    kind: 'ack' | 'push';
    /** Имя события — для push (и для наглядности ack) */
    event?: string;
    payload: any;
}