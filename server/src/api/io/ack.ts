/**
 * Acknowledgement envelope for socket.io callbacks.
 *
 * Every client request ("room:create", "room:join", game actions) is
 * answered with a single callback argument of this shape, so the client
 * has one uniform way to detect success/failure (no HTTP status codes,
 * no separate error channel for request-scoped errors).
 */
export interface GameError {
    /** ErrorCode from api_error (or HTTP-like status for infra errors) */
    code: number;
    message: string;
}

export type Ack<T> =
    | { ok: true, data: T }
    | { ok: false, error: GameError };

export function ackOk<T>(data: T): Ack<T> {
    return { ok: true, data };
}

export function ackFail(code: number, message: string): Ack<never> {
    return { ok: false, error: { code, message } };
}