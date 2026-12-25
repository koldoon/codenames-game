# 04. Серверная часть (backend)

Корень: `server/`. Код — TypeScript (strict, target es2017, CommonJS). Структура: `app/`
(приложение: контроллеры + сервисы), `model/` (предметная модель), `api/` (контракты),
`core/` (инфраструктура). Точка входа — `src/main.ts`.

Углублённо про ядро: [modules/games-service.md](modules/games-service.md),
[modules/games-gateway.md](modules/games-gateway.md), [modules/game-model.md](modules/game-model.md),
[modules/logecom.md](modules/logecom.md).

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

Единственный класс, знающий про express. Конструктор:

1. читает `version` из файла `dist/server/version` (пишется `postbuild` из git HEAD);
2. вешает обработчики `unhandledRejection` / `uncaughtException` — **только логируют**,
   процесс не останавливается;
3. запускает `bootstrap()` (async, результат конструктором не ожидается — сервер может
   ещё слушать порт, когда логгер уже напечатал «Application started»).

`bootstrap()`:

```
express() → express_ws(app)                       // WS-обёртка над тем же HTTP-сервером
requestContext = new ExpressRequestContext<RequestContextData>()
gamesService  = new GamesService()
gamesGateway  = new GamesGateway(ws.app, gamesService)
gamesController, dictionariesController, statController,
frontendController, notFoundController, errorsController   // все получают (app, ...) в конструктор

app.use(helmet())
   .use(compression())
   .use(requestContext.expressMiddleware())       // WeakMap<req, RequestContextData>
   .use(expressRequestIdMiddleware(requestContext))  // id (счётчик) + uid (4 символа)
   .use(expressLogMiddleware(req => requestContext.get(req).uid))

await initModules(gamesService, gamesController, dictionariesController,
                  gamesGateway, statController, notFoundController,
                  frontendController, errorsController)   // порядок: строго этот

await app.listen(Number(port), '0.0.0.0')
```

Все модули реализуют `OnApplicationInit` (`core/on_application_init.ts`) — метод `init()`,
в котором сами навешивают маршруты/подписки. Зависимости передаются только через конструкторы
(ручной DI). Порядок инициализации критичен — обоснование в [02-architecture.md](02-architecture.md#23-порядок-инициализации-важен).

## 4.3. Контроллеры (`src/app/controller/`)

Все контроллеры тонкие: распаковка параметров → вызов сервиса → обёртка в response-тип.
Асинхронные обработчики обёрнуты в `asyncJson()` (`core/express/async_json.ts`):
`res.json(await handler(req))`, ошибки → `next(e)`.

### `GamesController` — `/api/games`

```ts
Router()
  .get('/create',                              asyncJson(this.createGame))
  .get('/:gameId/status',                      asyncJson(this.getGameStatus))
  .get('/:gameId/agents/:agentId/uncover',     asyncJson(this.uncoverAgent))
  .post('/:gameId/commit-code', json(),        asyncJson(this.commitCode))
```

| Метод | Handler | Параметры | Сервис |
|---|---|---|---|
| GET `/api/games/create` | `createGame` | query: `dict` (число, по умолчанию 0), `from` (id предыдущей игры) | `createNewGame(Number(dict) || 0, String(from))` |
| GET `/api/games/:gameId/status` | `getGameStatus` | query: `player` (число → `PlayerType`) | `getGameStatus(gameId, Number(player))` |
| GET `/api/games/:gameId/agents/:agentId/uncover` | `uncoverAgent` | params: `agentId` → число | `uncoverAgent(gameId, Number(agentId))` |
| POST `/api/games/:gameId/commit-code` | `commitCode` | body: `{message: string}` (через `express.json()`) | `commitCode(gameId, message)` |

Замечания:

- `Number(dict) || 0` — некорректный/пустой `dict` молча превращается в 0 (первый словарь).
- `String(from)` при отсутствующем `from` даёт строку `"undefined"` — сервис трактует
  как «предыдущей игры нет», потому что `this.games.get("undefined")` вернёт undefined.
  Хрупко, но работает (см. [14-technical-debt.md](14-technical-debt.md)).
- Распознавание роли — только по query-параметру `player`, серверу «верят» на слово.

### `DictionariesController` — `/api/dictionaries`

GET `/index` → `{dictionaries: GamesService.getDictionaries()}`.

### `StatController` — `/api/stat`

GET `/info` → `{clientsConnected, totalGamesPlayed, upTime (pretty-ms), version}`.
`version` — конструкторный параметр (git-коммит из `dist/server/version`).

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

## 4.4. `GamesService` (`src/app/service/games_service.ts`) — ядро

Полный разбор — [modules/games-service.md](modules/games-service.md). Кратко:

**Состояние:**

```ts
totalGamesPlayed = 0;
gameEvents$ = new Subject<{game, event}>();     // шина доменных событий
gamesChain$  = new Subject<{prevGameId, nextGameId}>();
dictionaries: Dictionary[] = [];                // загружается из dist/data/*.yaml
games = new Map<GameId, GameModel>();
dataDir = appRoot/../data;  lastGamesFile = dataDir/games.json;
```

**`init()`**: подписка на SIGINT/SIGTERM → `storeGames()`; `loadDictionaries()`;
`loadGames()`; `beginOldGamesRemovingCycle(1 час)`.

**Публичные методы:**

| Метод | Поведение |
|---|---|
| `getDictionaries()` | карта словарей в `DictionaryDescription` + `words_example` (5 случайных слов) |
| `createNewGame(dictionaryId, prevGameId?)` | валидирует словарь; если `prevGameId` и у предыдущей игры уже есть «активная» (последняя) игра цепочки — возвращает её id (дедупликация); иначе создаёт `GameModel`, инициализирует доской из 25 случайных слов, линкует в цепочку (`rootGame`, `lastGame`, `gameInChain`), публикует в `gamesChain$` |
| `getGameStatus(gameId, playerType)` | берёт **активную** игру цепочки; для `Spymaster` — реальные стороны всех агентов; для `Regular` — сторона только у раскрытых, у остальных `UNKNOWN` (и поле `uncovered` вообще не сериализуется) |
| `uncoverAgent(gameId, agentIndex)` | 404 если игры/агента нет; `game.uncoverAgent()`; 400 если нельзя; рассылает новые события в `gameEvents$`; при завершении игры инкрементит `totalGamesPlayed` |
| `commitCode(gameId, message)` | парсит `"слово число"` (разделители пробел/запятая/точка с запятой); валидирует `count ∈ [0, 9]`; `game.commitHint()`; 400 если игра завершена; публикует последнее событие |

**Фоновые/служебные:**

- `beginOldGamesRemovingCycle(intervalMs)` — рекурсивный цикл: удаляет игры, у которых
  `now - getActiveGame().lastModified > intervalMs`. Ключевой нюанс: сравнивается дата
  **активной (последней) игры цепочки**, поэтому цепочка живёт, пока «свежа» хотя бы её
  последняя игра (comment в коде объясняет: игрок может войти по ссылке на любую игру цепочки).
  Побочный дефект: лог всегда печатает `games_removed: 0` (переменная `const gamesRemoved = 0`).
- `storeGames()` — `JSON.stringify` всех игр с replacer'ом (ссылки `rootGame`/`lastGame`
  заменяются на id), запись в `games.json`, `process.exit()`.
- `loadGames()` — чтение `games.json`, восстановление через `serialization.extract()`
  (без декораторов → «сырое» извлечение по типам целевых полей), затем второй проход
  восстанавливает ссылки `rootGame`/`lastGame` по id.
- `loadDictionaries()` — `readdirSync(dataDir)`, фильтр `*.yaml`, **сортировка по имени файла**;
  id словаря = индекс в массиве (0 = `1-gaga.yaml`, 1 = `2-denull.yaml`, 2 = `3-adult.yaml`).

## 4.5. `GamesGateway` (`src/app/service/games_gateway.ts`) — WebSocket

Полный разбор — [modules/games-gateway.md](modules/games-gateway.md). Кратко:

**Состояние:** `clientsCount`, `gamePlayers: Map<GameId, Set<WebSocket>>`,
`playerGame: Map<WebSocket, GameId>`.

**`init()`**: `app.ws('/api/stream', onClientConnected)`; цикл ping/pong (10 с); подписка
на `gameEvents$` и `gamesChain$`.

- `onClientConnected(ws, req)` — инкремент счётчика, лог IP (`x-forwarded-for` или
  `remoteAddress`), обработчики `close` и `message`. **`JSON.parse` в обработчике сообщений
  без try/catch** — некорректный JSON выбросит исключение в конвейер процесса
  (см. [14-technical-debt.md](14-technical-debt.md)).
- `onJoinGame(ws, gameId)` — `movePlayerToGame` + рассылка `PlayerJoined` с числом игроков.
- `movePlayerToGame(ws, toGameId)` — перемещает сокет между комнатами; если старая комната
  опустела — удаляет её запись и НЕ шлёт `PlayerLeft`; иначе шлёт `PlayerLeft`.
- Подписка на `gameEvents$` → `GameEventMessage` всем игрокам игры;
  на `gamesChain$` → `JoinGameMessage` игрокам **предыдущей** игры (клиент редиректит на новую).
- `beginClientsPingPongCycle` — раз в 10 с `ws.ping(1)` каждому подключённому сокету
  (nginx рвёт неактивные соединения через 30 с); при ошибке — отцепить игрока.

## 4.6. Модель (`src/model/`)

### `GameModel` (`game_model.ts`)

Главная сущность. Поля: `boardSize = 25`, `id = generateId(8)`, `board: Agent[]`,
`move: GameMove`, `events: GameEvent[]`, `redLeft/blueLeft = 8`, `isFinished`,
`lastModified: Date`, `rootGame`/`lastGame` (в конструкторе — ссылки на себя),
`gameInChain = 1`.

Методы: `getActiveGame()` (= `rootGame.lastGame`), `getMainGame()` (= `rootGame`),
`init(names)`, `uncoverAgent(index)`, `commitHint(hint, matchCount)`,
приватный `createRandomizedAgentsSidesList(boardSize)`.

Алгоритмы подробно — [08-business-logic.md](08-business-logic.md) и
[modules/game-model.md](modules/game-model.md).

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
   `[code, ErrorMessage[code] || ErrorCode[code]]`. Для `ErrorCode.WrongSpymasterHint`
   сообщение не задано в `ErrorMessage` → в ответ попадёт строка `'WrongSpymasterHint'`
   (имя члена enum).
3. **`ErrorCode`** (`api/api_error.ts`): `GameIsFinished=0, UncoverNotAllowed=1,
   WrongSpymasterHint=2, GameNotFound=3, AgentNotFound=4, DictionaryNotFound=5`.
   Человекочитаемые сообщения — в `ErrorMessage` (не для всех кодов).
4. **Контроллеры** не ловят ошибки сами — их делает `asyncJson()`.
5. **`ErrorsController`** — финальная точка (см. §4.3).

Примеры реальных ответов (проверено запуском, development-режим):

```
404 GameNotFound:    {"stack":"NotFoundError: Game not found\n ...","message":"Game not found",
                      "name":"NotFoundError","code":3}
400 UncoverNotAllowed:{"message":"Agent is already uncovered or game or move is finished or not yet inited",
                      "name":"BadRequestError","code":1, "stack":...}
400 range:           {"message":"Invalid code word match count Expected: [0-9], got NaN",
                      "name":"BadRequestError"}          // без code — assert.range его не ставит
404 api не найден:   {"message":"__no_log_error__","name":"NotFoundError","stack":...}
```

В production (`NODE_ENV=production`) поле `stack` удаляется до отправки.

## 4.8. `core/` — инфраструктурные утилиты

| Файл | Назначение | Ключевые детали |
|---|---|---|
| `assert.ts` | утверждения → HTTP-ошибки | type-guard'ы `asserts value`; см. §4.7 |
| `create_game_error.ts` | согласованная пара `[code, message]` | защита от copy/paste-ошибок |
| `serialization.ts` | `extract(target, source)` — десериализация plain-объекта в типизированный экземпляр | декораторы `@ExtractType/@ExtractArray/@ExtractEnum` + «сырой» путь по типам полей целевого объекта; кэширование injection-map по конструкторам; **в проде используется только в `loadGames()`** (GameModel без декораторов); вдохновлено as3-vanilla |
| `serialize_error.ts` | flat-копия собственных свойств ошибки | для JSON-ответов |
| `bind_class.ts` | bind всех методов экземпляра к `this` | вызывается в конструкторах GamesService/GamesGateway/GameModel/контроллеров; **используется и на фронте** (PageBoardComponent) |
| `generate_id.ts` | `generateId(length)` из алфавита без неоднозначных символов (`023456789abc...`, 58 символов) | `Math.random()`, **не криптографически стойкий**; для id игр (8 симв.) и request-uid (4 символа) |
| `async_delay.ts` | `asyncDelay(ms, data?)` | рекурсивные циклы очистки/ping |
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
- `game_status.ts` — `GameStatus` (то, что отдаёт `/status`);
- `dictionary_description.ts` — `DictionaryDescription`;
- `http/*` — по паре файлов на запрос/ответ каждого endpoint'а;
- `ws/game_messages.ts` — `Message` union + `enum MessageKind
  {JoinGame=0, PlayerJoined=1, PlayerLeft=2, Ping=3, GameEvent=4}`.

Эти же файлы импортирует фронтенд (общие контракты без отдельного пакета).

## 4.10. Транзакции, БД, файлы

- **БД нет.** Все данные — в памяти процесса.
- **Единственная файловая запись** — `dist/data/games.json` при SIGINT/SIGTERM
  (`storeGames`) и чтение при старте (`loadGames`). Атомарности записи нет
  (прямой `writeFileSync`; падение в момент записи повредит файл — при чтении ошибка
  ловится и логируется, игры просто не восстановятся).
- **Транзакций нет** и не нужно: операции над игрой синхронны внутри `GameModel`
  (JS однопоточен, `await`-ов внутри критических секций нет).
- Чтение словарей — только при старте; изменение YAML в рантайме не подхватывается.