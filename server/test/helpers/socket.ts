import { io, Socket } from 'socket.io-client';

/**
 * Подключение тестового клиента с ожиданием connect
 * (reconnection выключен — обрыв должен быть виден тесту сразу).
 */
export function connect(url: string, transport: 'websocket' | 'polling' = 'websocket'): Promise<Socket> {
    return new Promise((resolve, reject) => {
        const socket = io(url, {
            transports: [transport],
            reconnection: false,
            timeout: 5000
        });
        socket.on('connect', () => resolve(socket));
        socket.on('connect_error', err => reject(err));
    });
}

/** Отправка запроса с ожиданием ack-колбэка. */
export function emitAck(socket: Socket, event: string, payload?: any): Promise<any> {
    return new Promise(resolve => {
        if (payload === undefined)
            socket.emit(event, resolve);
        else
            socket.emit(event, payload, resolve);
    });
}

/** Ожидание одного push-события. */
export function nextEvent(socket: Socket, event: string, timeoutMs = 5000): Promise<any> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(
            () => reject(new Error(`timeout waiting for '${event}'`)),
            timeoutMs);
        socket.once(event, data => {
            clearTimeout(timer);
            resolve(data);
        });
    });
}

/** Ожидание нескольких push-событий одного имени (порядок сохраняется). */
export function nextEvents(socket: Socket, event: string, count: number, timeoutMs = 5000): Promise<any[]> {
    return new Promise((resolve, reject) => {
        const received: any[] = [];
        const timer = setTimeout(
            () => reject(new Error(`timeout waiting for ${count} x '${event}' (got ${received.length})`)),
            timeoutMs);
        const listener = (data: any) => {
            received.push(data);
            if (received.length === count) {
                clearTimeout(timer);
                socket.off(event, listener);
                resolve(received);
            }
        };
        socket.on(event, listener);
    });
}