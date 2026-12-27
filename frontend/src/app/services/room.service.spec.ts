import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Socket } from 'socket.io-client';
import { ackFail, ackOk } from '../../../../server/src/api/io/ack';
import {
    GameEventPush,
    GameStartedPush,
    IoEvent,
    RoomState
} from '../../../../server/src/api/io/room_messages';
import { GameStatus } from '../../../../server/src/api/game_status';
import { ErrorCode } from '../../../../server/src/api/api_error';
import { PlayerType } from '../../../../server/src/api/player_type';
import { Side } from '../../../../server/src/model/agent_side';
import { GameEventKind } from '../../../../server/src/model/game_log_item';
import { AppRoutingNavigationService } from '../app-routing-navigation.service';
import { RoomService } from './room.service';

/**
 * Модульные тесты RoomService: контракт клиента с сервером по socket.io.
 *
 * Реальный socket.io не используется: шов RoomService.createSocket()
 * подменяется фейком (минимальное подмножество Socket), что позволяет
 * детерминированно проверять:
 * - каждый запрос: имя события, payload, обработка ack-конверта;
 * - каждый push: обновление BehaviorSubject'ов game/playersCount;
 * - resync после reconnect (повторный room:join);
 * - реакции на ошибки (404-навигация, snackbar'и, reject промисов).
 *
 * Wire-контракт (имена событий, состав payload'ов) дополнительно закреплён
 * golden-протокольным тестом на сервере (server/test/protocol.test.ts).
 */

type Handler = (...args: any[]) => void;

/** Фейк socket.io-client Socket: только то, что использует RoomService. */
class FakeSocket {
    /** Все emit'ы клиента (запросы на сервер) в порядке отправки */
    emits: Array<{ event: string; payload?: any; ack?: Handler }> = [];

    private handlers = new Map<string, Handler[]>();

    on(event: string, handler: Handler) {
        const list = this.handlers.get(event) || [];
        list.push(handler);
        this.handlers.set(event, list);
    }

    emit(event: string, payload?: any, ack?: Handler) {
        this.emits.push({ event, payload, ack });
    }

    /** Имитация push'а от сервера: вызывает обработчики, зарегистрированные через on() */
    push(event: string, ...args: any[]) {
        (this.handlers.get(event) || []).forEach(handler => handler(...args));
    }

    /** Имитация ответа сервера: вызывает ack последнего emit'а данного события */
    answer(event: string, response: any) {
        const matches = this.emits.filter(e => e.event === event && e.ack);
        if (!matches.length)
            throw new Error(`FakeSocket: нет emit'а '${event}' для ответа`);
        matches[matches.length - 1].ack(response);
    }

    emitsOf(event: string) {
        return this.emits.filter(e => e.event === event);
    }
}

// Держатель: createSocket() вызывается из конструктора RoomService,
// до инициализации полей подкласса — поэтому фейк передаётся через holder.
const socketHolder: { socket: FakeSocket } = { socket: null as any };

class TestableRoomService extends RoomService {
    protected createSocket(): Socket {
        return <any>socketHolder.socket;
    }
}

/** Доска 25 карточек, все стороны UNKNOWN (вид рядового до вскрытий). */
function makeGame(overrides: Partial<GameStatus> = {}): GameStatus {
    return <GameStatus>{
        id: 'game1',
        board: Array.from({ length: 25 }, (_, i) =>
            <any>{ index: i, name: `word${i}`, side: Side.UNKNOWN, uncovered: false }),
        move: { hint: '', count: 0, isInited: false, isFinished: false, side: Side.RED },
        redLeft: 8,
        blueLeft: 9,
        isFinished: false,
        log: [],
        gameInRoom: 1,
        ...overrides
    };
}

function joinOk(playersCount: number, game: GameStatus) {
    return ackOk({
        roomState: <RoomState>{ playersCount, gamesInRoom: 1, isFinished: false },
        gameStatus: game
    });
}

describe('RoomService', () => {
    let fake: FakeSocket;
    let navigation: { toError: jasmine.Spy };
    let snackBar: { open: jasmine.Spy; dismiss: jasmine.Spy };
    let service: RoomService;

    beforeEach(() => {
        fake = new FakeSocket();
        socketHolder.socket = fake;

        navigation = { toError: jasmine.createSpy('toError') };
        snackBar = { open: jasmine.createSpy('open'), dismiss: jasmine.createSpy('dismiss') };

        // inject()-зависимости RoomService резолвятся из контекста
        // инъекции тестового модуля
        TestBed.configureTestingModule({
            providers: [
                { provide: AppRoutingNavigationService, useValue: navigation },
                { provide: MatSnackBar, useValue: snackBar }
            ]
        });
        service = TestBed.runInInjectionContext(() => new TestableRoomService());
    });

    afterEach(() => {
        socketHolder.socket = null as any;
    });

    // ------------------------------------------------------------------
    // createRoom
    // ------------------------------------------------------------------

    describe('createRoom', () => {
        it('отправляет room:create с dictIndex и резолвит roomId', async () => {
            const promise = service.createRoom(1);

            expect(fake.emitsOf(IoEvent.RoomCreate)).toEqual(
                jasmine.arrayWithExactContents([
                    jasmine.objectContaining({
                        event: IoEvent.RoomCreate,
                        payload: { dictIndex: 1 }
                    })
                ]));

            fake.answer(IoEvent.RoomCreate, ackOk({ roomId: 'room1' }));
            await expectAsync(promise).toBeResolvedTo('room1');
        });

        it('ack с ошибкой — промис реджектится с error', async () => {
            const promise = service.createRoom(0);
            fake.answer(IoEvent.RoomCreate, ackFail(500, 'boom'));

            await expectAsync(promise).toBeRejectedWith({ code: 500, message: 'boom' });
        });
    });

    // ------------------------------------------------------------------
    // joinRoom
    // ------------------------------------------------------------------

    describe('joinRoom', () => {
        it('отправляет room:join; успех — обновляет game и playersCount', () => {
            const game = makeGame();

            service.joinRoom('room1', PlayerType.Spymaster);
            expect(fake.emitsOf(IoEvent.RoomJoin)[0].payload)
                .toEqual({ roomId: 'room1', playerType: PlayerType.Spymaster });

            fake.answer(IoEvent.RoomJoin, joinOk(2, game));

            expect(service.game.value).toBe(game);
            expect(service.playersCount.value).toBe(2);
            expect(navigation.toError).not.toHaveBeenCalled();
            expect(snackBar.open).not.toHaveBeenCalled();
        });

        it('RoomNotFound — навигация на 404, состояние не меняется', () => {
            service.joinRoom('gone', PlayerType.Regular);
            fake.answer(IoEvent.RoomJoin, ackFail(ErrorCode.RoomNotFound, 'Room not found'));

            expect(navigation.toError).toHaveBeenCalledWith(404);
            expect(service.game.value).toBeUndefined();
            expect(snackBar.open).not.toHaveBeenCalled();
        });

        it('иная ошибка входа — snackbar, состояние не меняется', () => {
            service.joinRoom('room1', PlayerType.Regular);
            fake.answer(IoEvent.RoomJoin, ackFail(ErrorCode.NoActiveGame, 'no game'));

            expect(snackBar.open).toHaveBeenCalledWith(
                'Не получается подключиться к игре', 'Ой!',
                jasmine.objectContaining({ duration: 5000 }));
            expect(navigation.toError).not.toHaveBeenCalled();
            expect(service.game.value).toBeUndefined();
        });
    });

    // ------------------------------------------------------------------
    // reconnect / resync
    // ------------------------------------------------------------------

    describe('reconnect / resync', () => {
        it('после connect повторяет room:join (resync полным снапшотом)', () => {
            service.joinRoom('room1', PlayerType.Regular);
            expect(fake.emitsOf(IoEvent.RoomJoin).length).toBe(1);

            fake.push('connect');

            const joins = fake.emitsOf(IoEvent.RoomJoin);
            expect(joins.length).toBe(2);
            expect(joins[1].payload).toEqual({ roomId: 'room1', playerType: PlayerType.Regular });
        });

        it('connect без roomId — никаких запросов', () => {
            fake.push('connect');
            expect(fake.emitsOf(IoEvent.RoomJoin)).toEqual([]);
        });

        it('disconnect дольше 2 секунд — snackbar «Плохое соединение!»', fakeAsync(() => {
            fake.push('disconnect');

            tick(1999);
            expect(snackBar.open).not.toHaveBeenCalled();

            tick(1);
            expect(snackBar.open).toHaveBeenCalledWith(
                'Плохое соединение!', 'Твою ж мать!',
                jasmine.objectContaining({ duration: 5000 }));
        }));

        it('два быстрых disconnect — один snackbar (debounce)', fakeAsync(() => {
            fake.push('disconnect');
            tick(1000);
            fake.push('disconnect');
            tick(2000);

            expect(snackBar.open).toHaveBeenCalledTimes(1);
        }));

        it('disconnect + connect быстрее debounce — без snackbar', fakeAsync(() => {
            fake.push('disconnect');
            tick(1000);
            fake.push('connect');   // isConnected = true до срабатывания debounce
            tick(2000);

            expect(snackBar.open).not.toHaveBeenCalled();
        }));
    });

    // ------------------------------------------------------------------
    // push'и сервера
    // ------------------------------------------------------------------

    describe('push от сервера', () => {
        beforeEach(() => {
            service.joinRoom('room1', PlayerType.Regular);
            fake.answer(IoEvent.RoomJoin, joinOk(1, makeGame()));
        });

        it('room:state — обновляет playersCount', () => {
            fake.push(IoEvent.RoomState, <RoomState>{ playersCount: 3, gamesInRoom: 1, isFinished: false });
            expect(service.playersCount.value).toBe(3);
        });

        it('game:started — заменяет доску новым раундом', () => {
            const nextRound = makeGame({ gameInRoom: 2, id: 'game2' });

            fake.push(IoEvent.GameStarted, <GameStartedPush>{ gameStatus: nextRound });

            expect(service.game.value).toBe(nextRound);
            expect(service.game.value.gameInRoom).toBe(2);
        });

        it('game:event AgentUncovered (рядовой): сторона видна, uncovered=false', () => {
            const push = <GameEventPush>{
                event: { kind: GameEventKind.AgentUncovered, index: 5, side: Side.RED },
                move: { hint: 'ЯКОРЬ', count: 3, isInited: true, isFinished: false, side: Side.RED },
                blueLeft: 7,
                redLeft: 8
            };

            fake.push(IoEvent.GameEvent, push);

            const game = service.game.value;
            expect(game.board[5].side).toBe(Side.RED);
            expect(game.board[5].uncovered).toBe(false);   // флаг раскрытия — только у капитана
            expect(game.log).toContain(push.event);
            expect(game.move.count).toBe(3);
            expect(game.redLeft).toBe(8);
            expect(game.blueLeft).toBe(7);
        });

        it('game:event AgentUncovered (капитан): uncovered=true', () => {
            service.joinRoom('room1', PlayerType.Spymaster);
            fake.answer(IoEvent.RoomJoin, joinOk(1, makeGame()));

            fake.push(IoEvent.GameEvent, <GameEventPush>{
                event: { kind: GameEventKind.AgentUncovered, index: 2, side: Side.BLUE },
                move: { hint: 'X', count: 1, isInited: true, isFinished: false, side: Side.BLUE },
                blueLeft: 8,
                redLeft: 9
            });

            expect(service.game.value.board[2].side).toBe(Side.BLUE);
            expect(service.game.value.board[2].uncovered).toBe(true);
        });

        it('game:event GameFinished: isFinished + snackbar', () => {
            fake.push(IoEvent.GameEvent, <GameEventPush>{
                event: { kind: GameEventKind.GameFinished, sideWinner: Side.RED },
                move: { hint: 'X', count: 0, isInited: true, isFinished: true, side: Side.RED },
                blueLeft: 0,
                redLeft: 9
            });

            expect(service.game.value.isFinished).toBe(true);
            expect(snackBar.open).toHaveBeenCalledWith(
                'Игра завершена. \nНажмите \'Создать игру\' чтобы продолжить в той же компании!',
                'Супер!');
        });

        it('game:event без активной игры — игнорируется, без падения', () => {
            const fresh = TestBed.runInInjectionContext(() => new TestableRoomService());

            expect(() => fake.push(IoEvent.GameEvent, <GameEventPush>{
                event: { kind: GameEventKind.AgentUncovered, index: 0, side: Side.RED },
                move: { hint: 'X', count: 1, isInited: true, isFinished: false, side: Side.RED },
                blueLeft: 9,
                redLeft: 9
            })).not.toThrow();

            expect(fresh.game.value).toBeUndefined();
        });
    });

    // ------------------------------------------------------------------
    // startNewGame
    // ------------------------------------------------------------------

    describe('startNewGame', () => {
        it('без roomId — запрос не отправляется', () => {
            service.startNewGame();
            expect(fake.emitsOf(IoEvent.RoomNewGame)).toEqual([]);
        });

        it('отправляет room:new-game; успех — ничего не делает (доска придёт push\'ом)', () => {
            service.joinRoom('room1', PlayerType.Spymaster);
            fake.answer(IoEvent.RoomJoin, joinOk(1, makeGame()));

            service.startNewGame();
            expect(fake.emitsOf(IoEvent.RoomNewGame)[0].payload).toEqual({ roomId: 'room1' });

            fake.answer(IoEvent.RoomNewGame, ackOk({ gameStatus: makeGame({ gameInRoom: 2 }) }));
            expect(snackBar.open).not.toHaveBeenCalled();
        });

        it('GameNotFinished — snackbar «Игра ещё не закончена»', () => {
            service.joinRoom('room1', PlayerType.Spymaster);
            fake.answer(IoEvent.RoomJoin, joinOk(1, makeGame()));

            service.startNewGame();
            fake.answer(IoEvent.RoomNewGame, ackFail(ErrorCode.GameNotFinished, 'not finished'));

            expect(snackBar.open).toHaveBeenCalledWith(
                'Игра ещё не закончена, коллега!', 'Понятно',
                jasmine.objectContaining({ duration: 5000 }));
        });

        it('RoomNotFound — навигация на 404', () => {
            service.joinRoom('room1', PlayerType.Spymaster);
            fake.answer(IoEvent.RoomJoin, joinOk(1, makeGame()));

            service.startNewGame();
            fake.answer(IoEvent.RoomNewGame, ackFail(ErrorCode.RoomNotFound, 'gone'));

            expect(navigation.toError).toHaveBeenCalledWith(404);
        });
    });

    // ------------------------------------------------------------------
    // uncoverAgent
    // ------------------------------------------------------------------

    describe('uncoverAgent', () => {
        it('без roomId — запрос не отправляется', () => {
            service.uncoverAgent(3);
            expect(fake.emitsOf(IoEvent.GameUncover)).toEqual([]);
        });

        it('раскрытая/известная карточка (side != UNKNOWN) — запрос не отправляется', () => {
            const game = makeGame();
            game.board[3] = <any>{ index: 3, name: 'word3', side: Side.RED, uncovered: true };

            service.joinRoom('room1', PlayerType.Spymaster);
            fake.answer(IoEvent.RoomJoin, joinOk(1, game));

            service.uncoverAgent(3);
            expect(fake.emitsOf(IoEvent.GameUncover)).toEqual([]);
        });

        it('успех: карточка заменяется ответом сервера (uncovered=false для рядового)', () => {
            service.joinRoom('room1', PlayerType.Regular);
            fake.answer(IoEvent.RoomJoin, joinOk(1, makeGame()));

            service.uncoverAgent(7);
            expect(fake.emitsOf(IoEvent.GameUncover)[0].payload)
                .toEqual({ roomId: 'room1', index: 7 });

            fake.answer(IoEvent.GameUncover,
                ackOk({ agent: { index: 7, name: 'word7', side: Side.BLUE, uncovered: true } }));

            const card = service.game.value.board[7];
            expect(card.side).toBe(Side.BLUE);
            expect(card.uncovered).toBe(false);   // клиентский контракт: флаг не поднимаем
        });

        it('UncoverNotAllowed — snackbar «Не время раскрывать»', () => {
            service.joinRoom('room1', PlayerType.Regular);
            fake.answer(IoEvent.RoomJoin, joinOk(1, makeGame()));

            service.uncoverAgent(1);
            fake.answer(IoEvent.GameUncover, ackFail(ErrorCode.UncoverNotAllowed, 'not now'));

            expect(snackBar.open).toHaveBeenCalledWith(
                'Не время раскрывать, ждем шифровку из Центра!', 'Так и быть',
                jasmine.objectContaining({ duration: 5000 }));
        });
    });

    // ------------------------------------------------------------------
    // sendHint
    // ------------------------------------------------------------------

    describe('sendHint', () => {
        it('без roomId — резолвится сразу, запрос не отправляется', async () => {
            await expectAsync(service.sendHint('СЛОВО 3')).toBeResolved();
            expect(fake.emitsOf(IoEvent.GameHint)).toEqual([]);
        });

        it('отправляет game:hint с сообщением; успех — резолв + dismiss', async () => {
            service.joinRoom('room1', PlayerType.Spymaster);
            fake.answer(IoEvent.RoomJoin, joinOk(1, makeGame()));

            const promise = service.sendHint('ЯКОРЬ 3');
            expect(fake.emitsOf(IoEvent.GameHint)[0].payload)
                .toEqual({ roomId: 'room1', message: 'ЯКОРЬ 3' });

            fake.answer(IoEvent.GameHint,
                ackOk({ move: { hint: 'ЯКОРЬ', count: 4, isInited: true, isFinished: false, side: Side.RED } }));

            await expectAsync(promise).toBeResolved();
            expect(snackBar.dismiss).toHaveBeenCalled();
        });

        it('ошибка валидации — реджект + snackbar (значение в input сохраняется)', async () => {
            service.joinRoom('room1', PlayerType.Spymaster);
            fake.answer(IoEvent.RoomJoin, joinOk(1, makeGame()));

            const promise = service.sendHint('СЛОВО 99');
            fake.answer(IoEvent.GameHint, ackFail(ErrorCode.WrongSpymasterHint, 'bad hint'));

            await expectAsync(promise).toBeRejected();
            expect(snackBar.open).toHaveBeenCalledWith(
                'Вы что-то не то ввели, коллега! \nПроверьте: нужно ровно ОДНО СЛОВО и через ПРОБЕЛ ЦИФРА от 0 до 9',
                'Спасибо',
                jasmine.objectContaining({ duration: 6000, horizontalPosition: 'start' }));
        });

        it('RoomNotFound — навигация на 404 + реджект', async () => {
            service.joinRoom('room1', PlayerType.Spymaster);
            fake.answer(IoEvent.RoomJoin, joinOk(1, makeGame()));

            const promise = service.sendHint('ЯКОРЬ 3');
            fake.answer(IoEvent.GameHint, ackFail(ErrorCode.RoomNotFound, 'gone'));

            await expectAsync(promise).toBeRejected();
            expect(navigation.toError).toHaveBeenCalledWith(404);
        });
    });
});