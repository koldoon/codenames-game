# 07. Модель данных

**Базы данных в проекте нет** (итерация 1 архитектуры «комнаты»). Все данные живут в
оперативной памяти процесса; сохранение между перезапусками сводится к одному файлу-снимку
(`rooms.json`), YAML-словари — только для чтения. Это осознанное решение
(README: «No any database is used, all the games are kept in runtime memory»); шов
`RoomStore` под итерацию 2 (MongoDB) — [16-rooms-and-socketio.md §16.6](16-rooms-and-socketio.md).
В ветке `mongodb-support` был зачаток MongoDB-слоя (`room_model.ts`, `storage/room.ts`,
`mongodb_transport.ts`), но в `master` он не попал.

## 7.1. ER-диаграмма сущностей в памяти

```mermaid
erDiagram
    ROOM ||--o{ PLAYER_SESSION : "players (runtime-only)"
    ROOM ||--|| GAME_MODEL : "currentGame (активный раунд)"
    ROOM ||--o{ ROOM_GAME_RECORD : "gamesHistory (завершённые)"
    GAME_MODEL ||--o{ AGENT : "board (25)"
    GAME_MODEL ||--|| GAME_MOVE : "move (текущий)"
    GAME_MODEL ||--o{ GAME_EVENT : "events (лог)"
    DICTIONARY ||--o{ GAME_MODEL : "источник слов"

    ROOM {
        string id PK "generateId(8) — стабильная ссылка всей игры"
        int dictionaryId "индекс словаря"
        date createdAt "когда создана"
        date lastActivityAt "touch на join/leave/ход/событие (cleanup)"
        int gamesInRoom "номер текущего раунда (замена gameInChain)"
    }
    PLAYER_SESSION {
        string socketId PK "id сокета socket.io"
        int playerType "0 Regular / 1 Spymaster"
        date joinedAt "когда вошёл"
    }
    ROOM_GAME_RECORD {
        string id PK "id раунда"
        int gamesInRoom "номер раунда в комнате"
        date finishedAt "когда завершён"
    }
    GAME_MODEL {
        string id PK "generateId(8)"
        int boardSize "= 25 (константа)"
        int indexInRoom "номер раунда в комнате (1-based)"
        date lastModified "обновляется при каждом uncoverAgent"
        int redLeft "осталось красных, старт 8 (+1 стартовой стороне)"
        int blueLeft "осталось синих, старт 8 (+1 стартовой стороне)"
        bool isFinished "завершена ли игра"
    }
    AGENT {
        int index "0..24, позиция на доске"
        string name "слово из словаря"
        int side "Side: 0 UNKNOWN / 1 RED / 2 BLUE / 3 ASSASSIN / 4 NEUTRAL"
        bool uncovered "раскрыт ли"
    }
    GAME_MOVE {
        string hint "слово-шифровка"
        int count "внутреннее: matchCount+1 (или 25 при '0')"
        int side "PlayerSide: 1 RED / 2 BLUE — чей ход"
        bool isFinished "ход исчерпан/завершён"
        bool isInited "была ли хотя бы одна шифровка"
    }
    GAME_EVENT {
        int kind "0 AgentUncovered / 1 SpymasterHint / 2 GameFinished"
        int index "для AgentUncovered"
        int side "сторона агента / сторона шифровки / победитель"
        string hint "для SpymasterHint"
        int count "исходное число шифровки"
    }
    DICTIONARY {
        string name "из YAML"
        string description "из YAML"
        bool warning "из YAML (warn)"
        string_array dictionary "уникальные слова"
    }
```

Исходник: [`diagrams/data-model-er.mmd`](diagrams/data-model-er.mmd).

## 7.2. `Room` — контейнер сущностей; `GameModel` — раунд

### `Room` (`server/src/model/room.ts`)

Комната = стабильная ссылка всей игры (вся «цепочка» больше не нужна: раунды идут
последовательно внутри одной комнаты).

| Поле | Тип | Инициализация | Назначение |
|---|---|---|---|
| `id` | `string` | `generateId(8)` | публичный идентификатор (вся ссылка `/room/:id/...`); **не** `readonly` — восстанавливается из `rooms.json` |
| `dictionaryId` | `number` | `0` | индекс словаря комнаты |
| `createdAt` | `number` | `Date.now()` | когда создана |
| `lastActivityAt` | `number` | `Date.now()` | touch на join/leave/ход/событие; питание cleanup-цикла (1 час) |
| `players` | `PlayerSession[]` | `[]` | **runtime-only**, в `rooms.json` не сохраняется |
| `currentGame` | `GameModel \| null` | `null` | активный раунд; после `createRoom` — всегда непусто |
| `gamesHistory` | `RoomGameRecord[]` | `[]` | записи завершённых раундов (идемпотентны по id игры) |
| `gamesInRoom` | `number` | `0` | счётчик раундов; при старте раунда `++` → `game.indexInRoom` |

### `GameModel` (`server/src/model/game_model.ts`)

Раунд игры. Как класс напрямую не сохраняется — при восстановлении из `rooms.json`
создаётся через `serialization.extract(new GameModel(), plainObject)`.

| Поле | Тип | Инициализация | Назначение |
|---|---|---|---|
| `id` | `readonly string` | `generateId(8)` | идентификатор раунда |
| `boardSize` | `readonly number` | `25` | размер доски (жёстко) |
| `board` | `Agent[]` | `[]` → заполняется в `init()` | 25 карточек |
| `move` | `GameMove` | `{hint:'', count:0, isFinished:false, isInited:false, side:RED}` | текущий ход; после `init()` сторона = «первая сторона» |
| `events` | `GameEvent[]` | `[]` | полный лог событий раунда (растёт без ограничения) |
| `redLeft` / `blueLeft` | `number` | `8` / `8` | сколько агентов команды не раскрыто; в `init()` +1 стартовой стороне |
| `isFinished` | `boolean` | `false` | завершена ли игра |
| `lastModified` | `Date` | `new Date()` | обновляется **только** в `uncoverAgent` (шифровки его не двигают!) |
| `indexInRoom` | `number` | `0` | номер раунда в комнате; выставляется `RoomsService.startNextRound` |

Методы: `init(names)`, `uncoverAgent(index)`, `commitHint(hint, matchCount)`,
приватный `createRandomizedAgentsSidesList(boardSize)`. Поля цепочки
(`rootGame`/`lastGame`/`gameInChain`) и хелперы `getActiveGame`/`getMainGame` **удалены**
вместе с архитектурой цепочек.

**Инварианты (следуют из кода, отдельными проверками не закреплены):**

- `board.length == 25` после `init()`;
- стороны на доске: ровно 1 `ASSASSIN`, 7 `NEUTRAL`, по 8 `RED`/`BLUE` + 1 дополнительная
  карточка стартовой стороне (итого 9 у стартовавшей команды, 8 у другой);
- `redLeft`/`blueLeft` равны числу **нераскрытых** агентов соответствующей стороны
  (убийца и нейтралы на счётчики не влияют);
- `move.count` — сколько агентов ещё можно раскрыть в текущем ходе;
- `isInited == false` только до первой шифровки; в этом состоянии раскрытие запрещено;
- игра завершается, когда `redLeft == 0` или `blueLeft == 0` или раскрыт `ASSASSIN`;
- в комнате всегда ровно один `currentGame` (появляется в `createRoom`, меняется
  только через `startNextGame` при завершённом раунде).

## 7.3. `Agent`, `GameMove`, `GameEvent`, `PlayerSession`

Это **интерфейсы/типы**, а не классы (кроме `Room`/`GameModel`):

```ts
interface Agent { readonly index: number; readonly name: string; side: Side; uncovered: boolean }

interface GameMove { hint: string; count: number; side: PlayerSide; isFinished: boolean; isInited: boolean }

type GameEvent = AgentUncovered | SpymasterHint | GameFinished;
interface AgentUncovered { kind: GameEventKind.AgentUncovered; index: number; side: Side }
interface SpymasterHint  { kind: GameEventKind.SpymasterHint; side: PlayerSide; hint: string; count: number }
interface GameFinished   { kind: GameEventKind.GameFinished; sideWinner: PlayerSide }

interface PlayerSession { socketId: string; playerType: PlayerType; joinedAt: number }
interface RoomGameRecord { id: string; gamesInRoom: number; finishedAt: number }
```

Enum'ы: `Side {UNKNOWN=0, RED=1, BLUE=2, ASSASSIN=3, NEUTRAL=4}` (`agent_side.ts`),
`PlayerSide = Side.RED | Side.BLUE` (`player_side.ts`),
`GameEventKind {AgentUncovered=0, SpymasterHint=1, GameFinished=2}` (`game_log_item.ts`),
`PlayerType {Regular=0, Spymaster=1}` (`api/player_type.ts`).

Замечания:

- В `AgentUncovered` и `GameFinished` сторона — это **реальная** сторона агента/победитель.
  События уходят всем игрокам комнаты, но это допустимо: раскрытый агент — публичная
  информация, а «победитель» объявляется в конце игры.
- `GameEvent` хранится в `game.events` без ограничения длины и полностью отдаётся в
  ack `room:join` / push `game:started` (поле `log`) — на длинных играх лог раздувает
  payload (см. [14](14-technical-debt.md)).

## 7.4. Словари (`Dictionary` / `LocalDictionaryImpl`)

Формат файла (`data/*.yaml`, копируется в `dist/data/`):

```yaml
name: GaGa Games Standard        # отображаемое имя
description: |                   # описание (многострочное)
  Стандартный набор ...
warn: true                       # опционально; только у 3-adult.yaml (18+)
words: |                         # слова через пробел/запятую/точку с запятой/переносы
  вождь подьем полис ...
```

Обработка (`local_dictionary_impl.ts::loadFromFile`):

1. `js-yaml.load` (v4);
2. `words` → `String(...)`, split по `/[\s;,]+/`, trim, отбрасывание пустых;
3. дедупликация через `Set` (в `3-adult.yaml` есть дубликат: 400 слов → 399 уникальных);
4. `warning = Boolean(doc.warn)`.

Загрузка (`DictionariesService.loadDictionaries`): `readdirSync(dataDir)` → фильтр `*.yaml` →
**сортировка по имени файла** → по одному `LocalDictionaryImpl` на файл. Индекс в массиве =
`dictionaryId` комнаты / `dictIndex` запроса. Фактический порядок: `1-gaga.yaml` (0),
`2-denull.yaml` (1), `3-adult.yaml` (2).

`getRandomWords(count)` — перемешивается массив маркеров `[true×count, false×(len-count)]`,
затем фильтрация словаря по маркерам (сохраняя исходный порядок слов). Используется для
доски (25 слов) и для `words_example` (5 слов) — **без повторного использования слов
между вызовами не гарантируется** (для доски это неважно: 25 из сотен).

## 7.5. Файл `rooms.json` (единственное сохранение между перезапусками)

Путь: `dist/data/rooms.json` (`InMemoryRoomStore.file`).

**Запись** — только по сигналам `SIGINT`/`SIGTERM` (`RoomsService.storeAndExit` →
`store.saveAll()`): каждая комната сериализуется plain-объектом
`{id, dictionaryId, createdAt, lastActivityAt, currentGame, gamesHistory, gamesInRoom}`
(без `players` — presence runtime-only); `currentGame` — весь `GameModel` как plain-структура
(ссылочных полей больше нет — рекурсивных циклов не возникает). Запись не атомарная
(прямой `writeFileSync`; повреждение при падении в момент записи возможно — чтение при
старте обёрнуто в try/catch, при ошибке комнаты просто не восстановятся). Затем
`process.exit()`.

**Чтение** — при старте (`InMemoryRoomStore.loadAll`):

1. `JSON.parse` файла;
2. для каждой записи: поля копируются в новый `Room`; `currentGame` восстанавливается
   через `extract(new GameModel(), obj)` — «сырое» извлечение (GameModel без декораторов):
   примитивы маппятся по типам полей цели, `Date` (`lastModified`) — через `dateMapper`,
   массивы (`board`, `events`) — как есть (plain-объекты), вложенные объекты (`move`) —
   рекурсивно;
3. ошибки — warn в лог, процесс стартует без восстановленных комнат.

Устаревший `dist/data/games.json` (формат цепочки игр) при старте **удаляется**
(`RoomsService.removeObsoleteGamesFile`, решение #6 спеки 16).

Файл создаётся только при graceful-остановке. При `SIGKILL`/падении процесса состояние
терится. В проде каталог `/svc/codenames/data` — именованный том `codenames-data`
(снимок переживает пересоздание контейнера; см. [11-infrastructure](11-infrastructure-and-deployment.md)).

## 7.6. Что НЕ хранится нигде

- Игроки/сессии — `PlayerSession` живут только в памяти (`room.players`), в `rooms.json`
  не попадают; reconnect = новая сессия. Игрок — анонимная socket-сессия, не человек.
- Полные доски/логи завершённых раундов — в `gamesHistory` только счётчики
  (`{id, gamesInRoom, finishedAt}`); `totalGamesPlayed` — тоже только в памяти.
- Настройки пользователей, кэши, метрики — отсутствуют.

## 7.7. Индексы, ограничения, миграции

Применимо лишь отчасти (нет БД):

- «Индексы»: поиск комнаты — `Map.get(roomId)` O(1); io-комнаты socket.io — свой реестр;
  обратный поиск комнаты сокета — `Map<socketId, roomId>` в `RoomsGateway` O(1);
  сессия игрока — линейный поиск по `room.players` (маленький массив).
- «Уникальность»: id генерируются случайно (8 символов, 58 алфавит → ~1.3·10¹⁴ вариантов);
  коллизии не проверяются (при совпадении `store.save` затрёт существующую комнату —
  теоретический риск, практически ничтожный).
- «Миграции»: отсутствуют. Формат `rooms.json` меняется вместе с кодом; обратной
  совместимости нет. Формат `games.json` **несовместим намеренно** — старый файл удаляется
  при старте новой версии (решение #6 спеки 16).
- «Правила удаления»: комнаты удаляются циклом очистки (1 час без `lastActivityAt`);
  комната — единичная сущность, «предков цепочки» держать не нужно (в старой архитектуре
  cleanup был сложнее из-за цепочек).