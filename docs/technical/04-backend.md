# 04. Серверная часть (backend)

Корень: `server/`. Код — TypeScript (strict, target es2017, CommonJS, `skipLibCheck`). Структура: `app/`
(приложение: контроллеры + сервисы), `model/` (предметная модель), `api/` (контракты),
`core/` (инфраструктура). Точка входа — `src/main.ts`.

> **Архитектура игр — «комнаты + socket.io»** (итерация 1, декабрь 2026).
> Полная спецификация с мотивацией и протоколом решений —
> [16-rooms-and-socketio.md](16-rooms-and-socketio.md). Старая архитектура
> «цепочка игр + express-ws» удалена; её разбор в
> [modules/games-service.md](modules/games-service.md) и
> [modules/games-gateway.md](modules/games-gateway.md) — историческая справка.

## 4.1. Точка входа: `src/main.ts`

```ts
Logecom.configure()
    .use(new ErrorFormatter(config))
    .use(new HttpFormatter(config))
    .use(new ObjectFormatter(config))
    .use(new ConsoleTransport(config));

new Application(config.httpPort);
```

Порядок существен: сначала собирается конвейер логгера (все классы создают логгеры через
`Logecom.createLogger` в полях-инициализаторах), затем создаётся `Application`.

## 4.2. `Application` (`src/app/application.ts`)

Единственный класс, знающий про express и http-сервер. Конструктор:

1. читает `version` из файла `dist/server/version` (пишется `postbuild` из git HEAD);
2. вешает обработчики `unhandledRejection` / `uncaughtException` — **только логируют**,
   процесс не останавливается;
3. запускает `bootstrap()` (async, результат конструктором не ожидается — сервер может
   ещё слушать порт, когда логгер уже напечатал «Application started»).

`bootstrap()`:

```
express() → http.createServer(app)                // socket.io цепляется к этому серверу
requestContext = new ExpressRequestContext<RequestContextData>()
dictionariesService = new DictionariesService()
roomStore = new InMemoryRoomStore(dataDir/rooms.json)
roomsService  = new RoomsService(dictionariesService, roomStore)
roomsGateway  = new RoomsGateway(httpServer, roomsService)
dictionariesController, statController,
frontendController, notFoundController, errorsController   // все получают (app, ...) в конструктор

app.use(helmet())
   .use(compression())
   .use(requestContext.expressMiddleware())       // WeakMap<req, RequestContextData>
   .use(expressRequestIdMiddleware(requestContext))  // id (счётчик) + uid (4 символа)
   .use(expressLogMiddleware(req => requestContext.get(req).uid))

await initModules(dictionariesService, roomsService, roomsGateway,
                  dictionariesController, statController, notFoundController,
                  frontendController, errorsController)   // порядок: строго этот

await httpServer.listen(Number(port), '0.0.0.0')
```

Все модули реализуют `OnApplicationInit` (`core/on_application_init.ts`) — метод `init()`,
в котором сами навешивают маршруты/подписки. Зависимости передаются только через конструкторы
(ручной DI). Порядок инициализации критичен — обоснование в [02-architecture.md](02-architecture.md#23-порядок-инициализации-важен).
Особенности: `roomsService.init()` восстанавливает комнаты из `rooms.json` и запускает
cleanup-цикл; `roomsGateway.init()` создаёт `socket.io.Server` поверх http-сервера
(до `listen` — это допустимо, io подписывается на события сервера).

## 4.3. Контроллеры (`src/app/controller/`)

REST — только вспомогательный слой (словари и статистика). Все игровые операции
идут через socket.io (`RoomsGateway`, §4.5). Контроллеры тонкие: распаковка параметров →
вызов сервиса → обёртка в response-тип. Асинхронные обработчики обёрнуты в `asyncJson()`
(`core/express/async_json.ts`): `res.json(await handler(req))`, ошибки → `next(e)`.

### `DictionariesController` — `/api/dictionaries`

GET `/index` → `{dictionaries: DictionariesService.getDictionaries()}`.
Используется resolve'ом страницы `/room/new` на фронте.

### `StatController` — `/api/stat`

GET `/info` → `{clientsConnected, totalGamesPlayed, upTime (pretty-ms), version}`.
`clientsConnected` — из `RoomsGateway.clientsCount`; `version` — конструкторный параметр
(git-коммит из `dist/server/version`).

### `FrontendController`

```ts
this.app.use(express.static(this.frontendRoot))   // dist/frontend
        .use('/*', this.frontendMiddleware);      // sendFile('index.html')
```

`frontendRoot = path.join(appRoot, '../frontend')`. Любой GET-маршрут, не попавший в API
и не найденный как статический файл, отдаёт `index.html` (SPA-роутинг на клиенте).
Должен инициализироваться после API-контроллеров.

### `NotFoundController`

```ts
this.app.use('/api*',     this.notFound);
this.app.use('/*\.php*',  this.notFound);   // защита от сканеров WordPress и т.п.
```

`notFound` → `next(new httpErrors.NotFound(NO_LOG_ERROR))`. Ошибка с message
`'__no_log_error__'` не логируется (`ErrorsController`), но уходит клиенту как 404.

### `ErrorsController`

Единственный error-handling middleware (`app.use(fn)` с 4 аргументами):

```ts
onHttpError(err, req, res, next) {
    if (err.message !== NO_LOG_ERROR) this.logger.error(err);
    if (config.nodeEnv == 'production') delete err.stack;
    if (err instanceof httpErrors.HttpError)
        res.status(err.statusCode).json(serializeError(err));
    else
        res.status(500).send({ message: 'Unknown service error. See logs for details.' });
}
```

- `serializeError` (`core/serialize_error.ts`) копирует все собственные свойства ошибки
  в plain-объект → в ответе будут `message`, `name`, `statusCode`, и (если задан) `code`
  из `ErrorCode`. В development-режиме также прилетает `stack` (проверено живьём).
- Не-HttpError → 500 с общим сообщением (детали только в логе).
- Игровые ошибки через socket.io сюда **не попадают**: гейтвей ловит их сам и превращает
  в ack-конверт (`RoomsGateway.ackFailFrom`).

## 4.4. Игровое ядро: `RoomsService` + `DictionariesService`

Полный разбор архитектуры — [16-rooms-and-socketio.md](16-rooms-and-socketio.md). Кратко:

### `DictionariesService` (`src/app/service/dictionaries_service.ts`)

Загружает `*.yaml` из `dist/data/` при старте (сортировка по имени файла; id словаря =
индекс: 0 = `1-gaga.yaml`, 1 = `2-denull.yaml`, 2 = `3-adult.yaml`).
Методы: `getDictionaries()` (карты `DictionaryDescription` + 5 случайных слов примера),
`getRandomWords(dictionaryId, count)` (404 `DictionaryNotFound` при неверном индексе).

### `RoomsService` (`src/app/service/rooms_service.ts`)

**Состояние:**

```ts
totalGamesPlayed = 0;
gameEvents$     = new Subject<{room, event}>();   // шина доменных событий (uncover/hint/finish)
playersChanged$ = new Subject<Room>();            // состав игроков изменился
gameStarted$    = new Subject<{room, game}>();    // начат новый раунд
store: RoomStore;                                 // InMemoryRoomStore (шов под MongoDB)
```

**`init()`**: обработчики SIGINT/SIGTERM → `store.saveAll()` + exit; `store.loadAll()`
(восстановление из `rooms.json`); удаление устаревшего `games.json` (решение #6 спеки);
`beginRoomsCleanupCycle(1 час)`.

**Публичные методы:**

| Метод | Поведение |
|---|---|
| `createRoom(dictionaryId)` | создаёт `Room` + первый раунд (`gamesInRoom = 1`), сохраняет, возвращает комнату |
| `getRoom(roomId)` | 404 `RoomNotFound` если комнаты нет |
| `joinRoom(roomId, session)` | регистрирует `PlayerSession {socketId, playerType, joinedAt}` (замена по socketId — resync-safe), touch, `playersChanged$` |
| `leaveRoom(roomId, socketId)` | убирает сессию, touch, `playersChanged$` |
| `getRoomState(room)` | `{playersCount, gamesInRoom, isFinished}` |
| `getGameStatus(room, playerType)` | role-aware доска: `Spymaster` — реальные стороны всех агентов; `Regular` — сторона только у раскрытых, у остальных `UNKNOWN` (поле `uncovered` не сериализуется) |
| `startNextGame(roomId)` | 400 `GameNotFinished` если текущий раунд не закончен; иначе новый `GameModel` (`indexInRoom = ++gamesInRoom`), `gameStarted$` |
| `uncoverAgent(roomId, agentIndex)` | 404 если комнаты/агента нет; `game.uncoverAgent()`; 400 `UncoverNotAllowed` если нельзя; рассылает новые события в `gameEvents$`; при завершении — `totalGamesPlayed++` и запись в `gamesHistory` |
| `commitCode(roomId, message)` | парсит `"слово число"` (разделители пробел/запятая/точка с запятой); валидирует `count ∈ [0, 9]`; `game.commitHint()`; 400 `GameIsFinished` если раунд завершён; публикует событие |

**Фоновые/служебные:**

- `beginRoomsCleanupCycle(intervalMs)` — рекурсивный цикл: удаляет комнаты, у которых
  `now - lastActivityAt > intervalMs` (1 час). В отличие от cleanup'а цепочки игр,
  комната — единичная сущность: держать «предков цепочки» больше не нужно.
- `startNextRound(room)` — общий механизм первого и последующих раундов: история
  законченного раунда → новый `GameModel` → `gameStarted$`.
- `rememberFinishedGame(room, game)` — запись `{id, gamesInRoom, finishedAt}` в
  `gamesHistory` (идемпотентна по id игры).

### `RoomStore` (`src/app/service/room_store.ts`) — шов под БД

```ts
interface RoomStore {
    get(roomId): Promise<Room | null>;
    save(room): Promise<void>;
    delete(roomId): Promise<void>;
    listStale(olderThanMs): Promise<Room[]>;
    saveAll?(): Promise<void>;   // только in-memory: снапшот на диск
    loadAll?(): Promise<void>;   // только in-memory: восстановление со диска
}
```

Итерация 1 — `InMemoryRoomStore` (Map + `rooms.json`): presence игроков
(`players`) **не сохраняется**; `currentGame` сериализуется как plain-объект, при чтении
восстанавливается через `serialization.extract(new GameModel(), …)`. Итерация 2 —
`MongoRoomStore` (коллекции rooms/games); `RoomsService` и гейтвей не знают о смене
бэкенда.

## 4.5. `RoomsGateway` (`src/app/service/rooms_gateway.ts`) — socket.io

Единственный realtime-транспорт. `socket.io@4` поверх того же http-сервера, что и express
(namespace `/`, `serveClient: false` — клиент бандлится на фронте).

**Настройки:** `pingInterval: 25000`, `pingTimeout: 20000` (heartbeat встроен в socket.io —
самодельный ping-цикл старый гейтвей заменял больше не нужен), `transports: ['websocket', 'polling']`
(fallback чинит «плохое соединение»; nginx-конфиг трогать не пришлось: `location /`
проксирует всё с Upgrade-заголовками).

**Состояние:** `io: Server`, `clientsCount`, `socketRooms: Map<socketId, roomId>`
(для очистки при disconnect).

**Запросы (C→S) — все с ack-колбэком:** `room:create`, `room:join`, `room:new-game`,
`game:uncover`, `game:hint`. Контракты и формы ответов —
[16-rooms-and-socketio.md §16.4](16-rooms-and-socketio.md) и `src/api/io/`.

Ошибки сервисов (http-errors с `code` из `ErrorCode`) ловятся в каждом обработчике и
превращаются в `ackFail(code, message)` (`ackFailFrom`); 500-е дополнительно логируются.

**Push (S→C):** подписка на Subject'ы `RoomsService`:

- `gameEvents$` → `game:event` всем членам io-комнаты `room:<id>`;
- `playersChanged$` → `room:state` всем членам;
- `gameStarted$` → `game:started` **каждому сокету индивидуально** (board role-aware:
  капитану — с сторонами, рядовому — без; роль берётся из `room.players` сессий).

**Жизненный цикл сокета:** `connection` → навешивание обработчиков; `room:join` →
`attachSocketToRoom` (если сокет пришёл из другой комнаты — сначала покидает её: leave +
`leaveRoom`); `disconnect` → `leaveRoom` + очистка `socketRooms`.

**Доверенная роль** (tech debt, [14-technical-debt.md](14-technical-debt.md)): `playerType`
приходит от клиента в `room:join` и серверу «верят» — как и в старой архитектуре.
Аутентификация игроков — вне итерации 1.

## 4.6. Модель (`src/model/`)

### `GameModel` (`game_model.ts`)

Раунд игры внутри комнаты. Поля: `boardSize = 25`, `id = generateId(8)`, `board: Agent[]`,
`move: GameMove`, `events: GameEvent[]`, `redLeft/blueLeft = 8`, `isFinished`,
`lastModified: Date`, `indexInRoom` (номер раунда в комнате, выставляется `RoomsService`).

Методы: `init(names)`, `uncoverAgent(index)`, `commitHint(hint, matchCount)`,
приватный `createRandomizedAgentsSidesList(boardSize)`.
Поля цепочки (`rootGame`/`lastGame`/`gameInChain`) удалены вместе с архитектурой цепочек.

Алгоритмы подробно — [08-business-logic.md](08-business-logic.md) и
[modules/game-model.md](modules/game-model.md).

### `Room` (`room.ts`)

Комната = стабильная ссылка всей игры. Поля: `id` (slug 8 символов; не `readonly` —
восстанавливается из `rooms.json`), `dictionaryId`, `createdAt`, `lastActivityAt`
(touch на join/leave/ход/событие — питание cleanup-цикла), `players: PlayerSession[]`
(runtime-only, не сохраняется), `currentGame: GameModel | null`, `gamesHistory:
RoomGameRecord[]`, `gamesInRoom`.

### Остальные файлы модели

- `agent.ts` — интерфейс `Agent {index, name, side, uncovered}` (не класс!).
- `agent_side.ts` — `enum Side {UNKNOWN=0, RED=1, BLUE=2, ASSASSIN=3, NEUTRAL=4}`.
- `player_side.ts` — `type PlayerSide = Side.RED | Side.BLUE`.
- `game_move.ts` — интерфейс `GameMove {hint, count, side, isFinished, isInited}`.
- `game_log_item.ts` — `GameEvent = AgentUncovered | SpymasterHint | GameFinished`,
  `enum GameEventKind {AgentUncovered=0, SpymasterHint=1, GameFinished=2}`.
- `dictionary.ts` — интерфейс `Dictionary {name, description, warning, getWords(), getRandomWords(count)}`.
- `local_dictionary_impl.ts` — загрузка YAML: `words` split'ится по `/[\s;,]+/`,
  тримятся, пустые отбрасываются, дубликаты убираются через `Set`; `warning` из поля `warn`.
  `getRandomWords(count)` — перемешивание массива булевых маркеров и фильтрация.

## 4.7. Обработка ошибок (сквозной контур)

1. **`core/assert.ts`** — namespace с типизированными утверждениями:
   - `assert.found(value, param)` → `httpErrors.NotFound` (404);
   - `assert.value(value, param)` → `httpErrors.BadRequest` (400);
   - `assert.range(value, [min, max], message)` → 400 с текстом `Expected: [min-max], got X`;
   - `param` может быть строкой/числом (сообщение/код) или парой `[code, message]`
     (формат `createGameError`). Если передана пара — `error.code = code`.
2. **`core/create_game_error.ts`** — `createGameError(code)` возвращает
   `[code, ErrorMessage[code] || ErrorCode[code]]`.
3. **`ErrorCode`** (`api/api_error.ts`): `GameIsFinished=0, UncoverNotAllowed=1,
   WrongSpymasterHint=2, RoomNotFound=3, AgentNotFound=4, DictionaryNotFound=5,
   NoActiveGame=6, GameNotFinished=7`. Человекочитаемые сообщения — в `ErrorMessage`.
4. **REST-контроллеры** не ловят ошибки сами — их делает `asyncJson()` + `ErrorsController`.
5. **Socket-гейтвей** ловит ошибки сам в каждом обработчике и отвечает ack-конвертом
   `{ok: false, error: {code, message}}` — HTTP-статусов в игровом пути нет вовсе.

Примеры ack-ответов с ошибками (проверено smoke-тестом):

```
room:join в несуществующую комнату → {ok:false, error:{code:3, message:"Room not found"}}
uncover раскрытой карты           → {ok:false, error:{code:1, message:"Agent is already uncovered or ..."}}
room:new-game во время игры       → {ok:false, error:{code:7, message:"Current game is not finished yet"}}
```

## 4.8. `core/` — инфраструктурные утилиты

| Файл | Назначение | Ключевые детали |
|---|---|---|
| `assert.ts` | утверждения → HTTP-ошибки | type-guard'ы `asserts value`; см. §4.7 |
| `create_game_error.ts` | согласованная пара `[code, message]` | защита от copy/paste-ошибок |
| `serialization.ts` | `extract(target, source)` — десериализация plain-объекта в типизированный экземпляр | декораторы `@ExtractType/@ExtractArray/@ExtractEnum` + «сырой» путь по типам полей целевого объекта; кэширование injection-map по конструкторам; **в проде используется в `InMemoryRoomStore.loadAll()`** (восстановление `GameModel` без декораторов); вдохновлено as3-vanilla |
| `serialize_error.ts` | flat-копия собственных свойств ошибки | для JSON-ответов |
| `bind_class.ts` | bind всех методов экземпляра к `this` | вызывается в конструкторах RoomsService/RoomsGateway/DictionariesService/RoomStore/GameModel/контроллеров; **используется и на фронте** (PageBoardComponent) |
| `generate_id.ts` | `generateId(length)` из алфавита без неоднозначных символов (`023456789abc...`, 58 символов) | `Math.random()`, **не криптографически стойкий**; для id игр и комнат (8 симв.) и request-uid (4 символа) |
| `async_delay.ts` | `asyncDelay(ms, data?)` | рекурсивные циклы очистки |
| `is_primitive.ts` | `value !== Object(value)` | для сериализации |
| `no_log_error.ts` | константа-маркер `'__no_log_error__'` | 404 сканеров |
| `on_application_init.ts` | интерфейс `init()` | контракт модулей |
| `express/async_json.ts` | обёртка async-контроллеров | `res.json(await handler(req))` + `next(e)` |
| `express/define_nested_routes.ts` | fluent-создание вложенных роутеров | **мёртвый код** |
| `express/context/*` | `ExpressRequestContext<T>` на `WeakMap<req, T>` + `requestIdMiddleware` | `id` — счётчик от старта, `uid` — 4 случайных символа; используется `HttpFormatter` для корреляции логов |
| `logecom/*` | система логирования | см. [modules/logecom.md](modules/logecom.md) |

### Logecom в двух словах

Синглтон-конвейер `LogTranslator`-ов (`translate(entry, next)`). `Logger` (по категории)
формирует `LogEntry {level, category, messages[], tags[], data?}` и отправляет в конвейер.
В `main.ts` собираются: `ErrorFormatter` (Error → stack/message), `HttpFormatter`
(ловит пары `IncomingMessage+ServerResponse` в messages и печатает строку запрос/ответ,
используя on-finished), `ObjectFormatter` (object → цветной JSON), `ConsoleTransport`
(печать в stdout с pid, датой, уровнем, категорией). Уровни: `Fatal/Error/Warn/Info/Debug/Log`.
Конфигурируется цветами через `config.colorize` (`NO_CONSOLE_COLORS`).

## 4.9. Контракты (`src/api/`)

Только типы/enum'ы, рантайм-кода нет (кроме enum'ов — они компилируются в объекты):

- `player_type.ts` — `enum PlayerType {Regular=0, Spymaster=1}`;
- `api_error.ts` — `ErrorCode` + `ErrorMessage`;
- `game_status.ts` — `GameStatus` (role-aware статус раунда: board/move/счётчики/log/`gameInRoom`);
- `dictionary_description.ts` — `DictionaryDescription`;
- `http/dictionaries_index_response.ts` — единственный оставшийся REST-контракт;
- `io/ack.ts` — ack-конверт `{ok:true, data} | {ok:false, error:{code, message}}` +
  хелперы `ackOk`/`ackFail`;
- `io/room_messages.ts` — `IoEvent` (имена событий, общий источник истины для сервера
  и фронта) + payload-типы всех запросов/ответов/push'ей.

Эти же файлы импортирует фронтенд (общие контракты без отдельного пакета).
Старый `ws/game_messages.ts` (union `Message` + `MessageKind`) удалён — socket.io
события типизированы именованными интерфейсами, а не discriminated union'ом.

## 4.10. Транзакции, БД, файлы

- **БД нет** (итерация 1). Все данные — в памяти процесса; шов `RoomStore` готовит
  итерацию 2 (MongoDB, [16-rooms-and-socketio.md §16.6](16-rooms-and-socketio.md)).
- **Единственная файловая запись** — `dist/data/rooms.json` при SIGINT/SIGTERM
  (`InMemoryRoomStore.saveAll`) и чтение при старте (`loadAll`). Атомарности записи нет
  (прямой `writeFileSync`; падение в момент записи повредит файл — при чтении ошибка
  ловится и логируется, комнаты просто не восстановятся). Presence игроков не сохраняется.
- Устаревший `dist/data/games.json` (формат цепочки игр) при старте **удаляется**
  (`RoomsService.removeObsoleteGamesFile`, решение #6 спеки).
- **Транзакций нет** и не нужно: операции над комнатой синхронны внутри `GameModel`
  (JS однопоточен, `await`-ов внутри критических секций нет).
- Чтение словарей — только при старте; изменение YAML в рантайме не подхватывается.