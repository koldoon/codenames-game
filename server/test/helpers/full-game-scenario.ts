import { Agent } from '../../src/model/agent';
import { GameEventKind } from '../../src/model/game_log_item';
import { IoEvent } from '../../src/api/io/room_messages';
import { PlayerType } from '../../src/api/player_type';
import { Side } from '../../src/model/agent_side';
import { maskVolatile, ProtocolStep } from './golden';
import { connect, emitAck, nextEvent, nextEvents } from './socket';

/**
 * Сценарий полной игры против живого сервера — общий для записи golden-фикстуры
 * (`npm run test:record`) и для сверки с ней (protocol.test.ts).
 *
 * Покрытие: оба транспорта (websocket у капитана, polling у напарника),
 * role-aware доска, шифровка, раскрытие, ошибка повторного раскрытия,
 * завершение игры (убийца), новый раунд в той же комнате, уход игрока,
 * resync новой сессией.
 *
 * Детерминированность обеспечивается сидированным Math.random
 * (installSeededRandom вызывается тестом/рекордером вокруг сценария).
 */
export async function runFullGameScenario(url: string): Promise<ProtocolStep[]> {
    const steps: ProtocolStep[] = [];

    const add = (name: string, kind: 'ack' | 'push', payload: any, event?: string) =>
        steps.push(maskVolatile({ name, kind, event, payload }));

    // 1. Подключения: капитан — websocket, напарник — polling
    const cap = await connect(url, 'websocket');
    const reg = await connect(url, 'polling');

    // 2. Создание комнаты (первый раунд стартует автоматически)
    const createAck = await emitAck(cap, IoEvent.RoomCreate, { dictIndex: 0 });
    add('cap:room:create', 'ack', createAck, IoEvent.RoomCreate);
    const roomId = createAck.data.roomId;

    // 3. Капитан входит: ack с полным role-aware состоянием
    const capJoin = await emitAck(cap, IoEvent.RoomJoin, { roomId, playerType: PlayerType.Spymaster });
    add('cap:room:join', 'ack', capJoin, IoEvent.RoomJoin);
    const capBoard: Agent[] = capJoin.data.gameStatus.board;

    // 4. Напарник входит (стороны скрыты); капитану уходит room:state
    const capStatePush = nextEvent(cap, IoEvent.RoomState);
    const regJoin = await emitAck(reg, IoEvent.RoomJoin, { roomId, playerType: PlayerType.Regular });
    add('reg:room:join', 'ack', regJoin, IoEvent.RoomJoin);
    add('cap:room:state:joined', 'push', await capStatePush, IoEvent.RoomState);

    // 5. Шифровка капитана; напарнику уходит game:event
    const regHintPush = nextEvent(reg, IoEvent.GameEvent);
    const hintAck = await emitAck(cap, IoEvent.GameHint, { roomId, message: 'ЯКОРЬ 3' });
    add('cap:game:hint', 'ack', hintAck, IoEvent.GameHint);
    add('reg:game:event:hint', 'push', await regHintPush, IoEvent.GameEvent);

    // 6. Напарник вскрывает первую карту ходящей стороны; события у обоих
    const moveSide = hintAck.data.move.side;
    const firstOwnIdx = capBoard.findIndex(card => card.side === moveSide);
    const capUncoverPush = nextEvent(cap, IoEvent.GameEvent);
    const regUncoverPush = nextEvent(reg, IoEvent.GameEvent);
    const uncoverAck = await emitAck(reg, IoEvent.GameUncover, { roomId, index: firstOwnIdx });
    add('reg:game:uncover', 'ack', uncoverAck, IoEvent.GameUncover);
    add('cap:game:event:uncover', 'push', await capUncoverPush, IoEvent.GameEvent);
    add('reg:game:event:uncover', 'push', await regUncoverPush, IoEvent.GameEvent);

    // 7. Ошибка: повторное раскрытие той же карты
    const dupUncover = await emitAck(reg, IoEvent.GameUncover, { roomId, index: firstOwnIdx });
    add('reg:game:uncover:duplicate', 'ack', dupUncover, IoEvent.GameUncover);

    // 8. Завершение: новая шифровка → вскрытие убийцы (два события на сокет)
    const regHint2Push = nextEvent(reg, IoEvent.GameEvent);
    const hint2Ack = await emitAck(cap, IoEvent.GameHint, { roomId, message: 'ФИНИШ 9' });
    add('cap:game:hint:final', 'ack', hint2Ack, IoEvent.GameHint);
    add('reg:game:event:hint-final', 'push', await regHint2Push, IoEvent.GameEvent);

    const assassinIdx = capBoard.findIndex(card => card.side === Side.ASSASSIN);
    const capFinishEvents = nextEvents(cap, IoEvent.GameEvent, 2);
    const regFinishEvents = nextEvents(reg, IoEvent.GameEvent, 2);
    const killAck = await emitAck(reg, IoEvent.GameUncover, { roomId, index: assassinIdx });
    add('reg:game:uncover:assassin', 'ack', killAck, IoEvent.GameUncover);
    add('cap:game:events:finish', 'push', await capFinishEvents, IoEvent.GameEvent);
    add('reg:game:events:finish', 'push', await regFinishEvents, IoEvent.GameEvent);

    // 9. Новый раунд в той же комнате: game:started каждому (role-aware)
    const capStarted = nextEvent(cap, IoEvent.GameStarted);
    const regStarted = nextEvent(reg, IoEvent.GameStarted);
    const newGameAck = await emitAck(cap, IoEvent.RoomNewGame, { roomId });
    add('cap:room:new-game', 'ack', newGameAck, IoEvent.RoomNewGame);
    add('cap:game:started', 'push', await capStarted, IoEvent.GameStarted);
    add('reg:game:started', 'push', await regStarted, IoEvent.GameStarted);

    // 10. Напарник отключается: капитану уходит обновлённый room:state
    const capLeaveState = nextEvent(cap, IoEvent.RoomState);
    reg.disconnect();
    add('cap:room:state:left', 'push', await capLeaveState, IoEvent.RoomState);

    // 11. Resync: новая сессия входит в ту же комнату и получает полный снапшот
    const resyncSocket = await connect(url, 'websocket');
    const resync = await emitAck(resyncSocket, IoEvent.RoomJoin, { roomId, playerType: PlayerType.Spymaster });
    add('resync:room:join', 'ack', resync, IoEvent.RoomJoin);
    resyncSocket.disconnect();

    cap.disconnect();

    return steps;
}

/** Проверка, что в сценарии завершение игры зафиксировано (для ассертов тестов). */
export function hasGameFinishedEvent(steps: ProtocolStep[]): boolean {
    return steps.some(step =>
        step.kind === 'push'
        && step.event === IoEvent.GameEvent
        && Array.isArray(step.payload)
        && step.payload.some((e: any) => e && e.event && e.event.kind === GameEventKind.GameFinished));
}