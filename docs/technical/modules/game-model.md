# Модуль: `GameModel`

Файл: `server/src/model/game_model.ts`. Чистое ядро правил игры: доска, ходы, события,
цепочки. Не зависит от Express/WS (единственные внешние зависимости — `generate_id` и
`shuffle-array`), поэтому легко тестируема изолированно (но тестов в настоящее время не имеет).

## Состояние экземпляра

| Поле | Тип | Значение по умолчанию |
|---|---|---|
| `id` | readonly string | `generateId(8)` |
| `boardSize` | readonly number | `25` |
| `board` | `Agent[]` | `[]` (заполняется в `init`) |
| `move` | `GameMove` | `{hint:'', count:0, isFinished:false, isInited:false, side: Side.RED}` — сторона «просто для инициализации» |
| `events` | `GameEvent[]` | `[]` |
| `redLeft` / `blueLeft` | number | `8` / `8` ((boardSize-1)/3) |
| `isFinished` | boolean | `false` |
| `lastModified` | Date | `new Date()` |
| `indexInRoom` | number | `0` (выставляется `RoomsService.startNextRound`) |

Конструктор вызывает `bindClass(this)`.

> **Архитектура «комнаты»** (декабрь 2026): `GameModel` — раунд внутри `Room`
> ([16-rooms-and-socketio.md](../16-rooms-and-socketio.md)). Поля цепочки
> (`rootGame`/`lastGame`/`gameInChain`) и методы `getActiveGame()`/`getMainGame()`
> удалены; номер раунда в комнате — `indexInRoom`.

### `init(names: string[])`

Требует ≥ `boardSize` слов (иначе `throw Error` → 500).

1. `createRandomizedAgentsSidesList(25)`:
   - `sideSize = (25-1)/3 = 8`;
   - список: 7×NEUTRAL, 1×ASSASSIN, 8×BLUE, 8×RED, + 1×firstMove;
   - `firstMove = Math.random() > 0.5 ? RED : BLUE`;
   - `shuffle(sides)`;
2. `move = {side: firstMove, hint:'', count:0, isFinished:false, isInited:false}`;
3. если `firstMove == BLUE` → `blueLeft += 1`, иначе `redLeft += 1` (стартовавшая команда
   имеет 9 агентов — отступление от настольных правил, см. [08 §8.3](../08-business-logic.md));
4. доска: 25 агентов, `name = names.pop()` (с конца массива!), `side = sides.pop()`,
   `uncovered: false`.

### `commitHint(hint: string, matchCount: number): GameMove | false`

- Если `isFinished` → `false` (сервер превратит в 400 `GameIsFinished`).
- `side = move.isInited ? (move.side == BLUE ? RED : BLUE) : move.side` — чередование после
  первой шифровки.
- `move = {hint, side, count: matchCount == 0 ? boardSize : matchCount + 1, isInited: true, isFinished: false}`.
- Push события `SpymasterHint {side, hint, count: matchCount}` (в событие — исходное число).
- Вернуть новый `move`.

### `uncoverAgent(index: number): Agent | null`

Возвращает `null` (→ 400 на уровне сервиса), если:
- агента с таким индексом нет;
- агент уже раскрыт;
- игра завершена;
- ход не активен: `!(move.isInited && !move.isFinished)`.

Иначе:

1. `agent.uncovered = true`; `move.count -= 1`; `lastModified = new Date()` (единственное
   место обновления `lastModified` в модели).
2. Push `AgentUncovered {side: agent.side, index}`.
3. `blueLeft--` / `redLeft--` для соответствующей стороны.
4. Завершение хода: `if (agent.side != move.side || move.count == 0) move.isFinished = true`.
5. Завершение игры: `if (!redLeft || !blueLeft || agent.side == ASSASSIN)`:
   - `move.isFinished = true; isFinished = true`;
   - `sideWinner = agent.side == ASSASSIN ? (move.side == RED ? BLUE : RED) : move.side`;
   - push `GameFinished {sideWinner}`.
6. Вернуть агента.

Свойства, важные для потребителей:

- одно раскрытие может добавить **два** события (AgentUncovered + GameFinished) — сервис
  рассылает все новые события подряд;
- нейтрал завершает ход, но не меняет счётчики и не завершает игру;
- убийца завершает игру победой противоположной ходящей команды.

## Раунды внутри комнаты (управляются из `RoomsService`)

Поля цепочки (`rootGame`/`lastGame`/`gameInChain`) и методы `getActiveGame()`/`getMainGame()`
**удалены** при переходе на архитектуру «комнаты» (декабрь 2026,
[16-rooms-and-socketio.md](../16-rooms-and-socketio.md)). Вместо них — `indexInRoom`:
номер раунда в комнате, выставляется `RoomsService.startNextRound` (`++room.gamesInRoom`).
Связь «предыдущий/следующий раунд» хранит комната (`currentGame` + `gamesHistory`).

## Сериализация

Класс **не** использует декораторы `@ExtractType` из `core/serialization.ts` — при
восстановлении из `rooms.json` работает «сырой» путь extract (типы полей целевого объекта;
`Date` для `lastModified`; массивы `board`/`events` копируются как plain-структуры).
Ссылочных полей в модели больше нет — отдельный проход восстановления ссылок не нужен.

## Связанные компоненты

`GamesService` (единственный потребитель), `GamesGateway` (через события), `LocalDictionaryImpl`
(источник слов для `init`), клиентские типы (`Agent`, `GameMove`, `GameEvent` — общие
интерфейсы из `server/src/model/`, импортируемые фронтом).