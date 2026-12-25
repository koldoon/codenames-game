# 02. Архитектура системы

## 2.1. Общая схема

Система — классическое клиент-серверное приложение «один процесс на всё»:

```mermaid
flowchart LR
    subgraph Browser["Браузер (Angular 9 SPA)"]
        UI["Компоненты страниц<br/>(board / join / new-game / ...)"]
        GS["GameService (singleton)<br/>+ rxjs webSocket"]
        DS["DictionariesService"]
        UI --> GS
        UI --> DS
    end

    subgraph Node["Процесс Node.js (один порт)"]
        direction TB
        subgraph HTTP["HTTP-слой (Express)"]
            MW["Middleware:<br/>helmet → compression →<br/>requestContext → requestId →<br/>expressLog"]
            GC["GamesController<br/>/api/games/*"]
            DC["DictionariesController<br/>/api/dictionaries/*"]
            SC["StatController<br/>/api/stat/*"]
            NF["NotFoundController<br/>/api*, /*.php*"]
            FC["FrontendController<br/>static + SPA fallback"]
            EC["ErrorsController<br/>error handler"]
        end
        subgraph WS["WebSocket-слой (express-ws)"]
            GG["GamesGateway<br/>/api/stream"]
        end
        SVC["GamesService<br/>Map&lt;gameId, GameModel&gt;"]
        MDL["GameModel / LocalDictionaryImpl"]
        GC --> SVC
        DC --> SVC
        SC --> SVC
        SC -.clientsCount.-> GG
        GG --> SVC
        SVC --> MDL
    end

    subgraph FS["Файловая система"]
        YAML[("dist/data/*.yaml<br/>словари (read-only при старте)")]
        JSON[("dist/data/games.json<br/>снимок при остановке")]
    end

    GS -- "HTTP /api/*" --> MW
    MW --> GC
    GS -- "WS /api/stream" --> GG
    SVC -- "loadDictionaries()" --> YAML
    SVC -- "storeGames() по SIGINT/SIGTERM" --> JSON
    FC -- "отдаёт dist/frontend" --> Browser
```

Исходники диаграмм: [`diagrams/system-architecture.mmd`](diagrams/system-architecture.mmd),
[`diagrams/component-diagram.mmd`](diagrams/component-diagram.mmd),
[`diagrams/backend-request-flow.mmd`](diagrams/backend-request-flow.mmd).

Ключевые следствия такой схемы:

1. **Один инстанс = вся система.** Состояние игр в памяти, поэтому масштабирование
   горизонтально невозможно без внешнего хранилища (в ветке `mongodb-support`
   была попытка уйти в БД — не реализована в master).
2. **Фронтенд — «глупый» клиент.** Вся игровая логика, валидация и состояния на сервере.
   Клиент только отображает и отправляет намерения.
3. **Типы общие, рантайм раздельный.** Frontend импортирует интерфейсы/enum'ы напрямую из
   `server/src/**` по относительным путям (11 файлов). Это даёт автоматическую синхронизацию
   контрактов, но жёстко связывает сборки двух проектов (см. [14-technical-debt.md](14-technical-debt.md)).

## 2.2. Слои сервера и разделение ответственности

```
main.ts                 — композиция корня: логгер + Application
  └── Application       — bootstrap: express(), express-ws, middleware, порядок инициализации модулей
        ├── Controllers — тонкий слой: маршруты + маппинг req→service, без логики
        │     GamesController / DictionariesController / StatController
        │     FrontendController / NotFoundController / ErrorsController
        ├── Services    — бизнес-логика и состояние
        │     GamesService  (игры, словари, очистка, сохранение в файл)
        │     GamesGateway  (WebSocket-розыгрыш событий, учёт подключений)
        └── Model       — предметная модель и данные
              GameModel / Agent / GameMove / GameEvent / Dictionary / LocalDictionaryImpl
core/                   — инфраструктурные утилиты (assert, serialization, bindClass, logecom, ...)
api/                    — контракты (интерфейсы запросов/ответов HTTP и WS, enum'ы ошибок)
```

Паттерны, реально используемые в коде:

| Паттерн | Где | Суть |
|---|---|---|
| **Ручной DI / конструкторная инъекция** | `Application.bootstrap()` | Все зависимости создаются в одном месте и передаются конструктором; контейнера нет |
| **Контракт инициализации `OnApplicationInit`** | `core/on_application_init.ts` | Каждый модуль сам регистрирует свои маршруты/подписки в `init()`; `Application.initModules()` awaits их по порядку |
| **Controller → Service** | все контроллеры | Контроллеры не содержат логики, только парсинг входных параметров |
| **Middleware-конвейер логгера** | `core/logecom/` | Цепочка `LogTranslator`-ов (форматтеры → транспорт), расширяемая без правок кода логирования |
| **Subject-шина событий** | `GamesService.gameEvents$`, `gamesChain$` | Сервис публикует доменные события, Gateway подписан и рассылает по WS |
| **Assert-исключения** | `core/assert.ts` + `createGameError()` | Бизнес-инварианты выражены как утверждения, выбрасывающие `http-errors` (400/404) |
| **Bind-class** | `core/bind_class.ts` | Привязка всех методов экземпляра к `this` (псевдо-DI без `.bind(this)` в callback'ах) |

## 2.3. Порядок инициализации (важен!)

`Application.bootstrap()` создаёт зависимости в порядке, учитывающем связи, затем подключает
middleware и вызывает `init()` модулей **строго в этом порядке**
(`server/src/app/application.ts`):

```
GamesService → GamesController → DictionariesController → GamesGateway →
StatController → NotFoundController → FrontendController → ErrorsController
```

Почему порядок значим:

- `GamesService.init()` загружает словари и игры **до** того, как контроллеры начнут принимать
  запросы (Express слушает порт только после `initModules`).
- `NotFoundController` регистрирует `use('/api*')` и `use('/*\.php*')` — должен стоять **после**
  всех API-контроллеров, иначе перехватит их маршруты.
- `FrontendController` регистрирует `use('/*')` (SPA-fallback) — поэтому должен стоять **перед**
  только ErrorsController (комментарий в файле: «This must be the last controller ... before
  errors handling»).
- `ErrorsController` регистрирует error-handler — обязан быть последним.

Диаграмма зависимостей модулей: [`diagrams/component-diagram.mmd`](diagrams/component-diagram.mmd).

## 2.4. Клиент-серверное взаимодействие

Два канала на одном порту:

### HTTP (запросы-ответы)

Все мутации и чтение состояния — через REST-подобный API (`/api/games/*`, `/api/dictionaries/index`,
`/api/stat/info`). Контроллеры тонкие: распарсить параметры → вызвать `GamesService` →
обернуть ответ в типизированный response-интерфейс (`api/http/*`). Асинхронные обработчики
обёрнуты в `asyncJson()` (`core/express/async_json.ts`), который пробрасывает ошибки в middleware-стек.

### WebSocket (push-события)

`GamesGateway` поднимает endpoint `/api/stream` через `express-ws`. Протокол простой
(см. [06-api-reference.md](06-api-reference.md)):

- Клиент → сервер: только `{kind: JoinGame, gameId}` (подписка на комнату игры).
- Сервер → клиент: `PlayerJoined` / `PlayerLeft` (счётчик игроков), `GameEvent` (раскрытие агента,
  шифровка, завершение игры — с актуальными `move`, `redLeft`, `blueLeft`), `JoinGame`
  (перенаправление на новую игру в цепочке).

Рассылка адресная: `gamePlayers: Map<GameId, Set<WebSocket>>` + обратный указатель
`playerGame: Map<WebSocket, GameId>`. Событие игры уходит только подписчикам конкретной игры.

### Жизненный цикл соединения (проверено живьём)

```mermaid
sequenceDiagram
    participant B as Браузер
    participant S as Сервер (Express/WS)

    Note over B,S: HTTP
    B->>S: GET /api/games/create?dict=0
    S-->>B: {gameId: "B2Tj39Cr"}
    B->>S: GET /api/games/B2Tj39Cr/status?player=1
    S-->>B: GameStatus (все стороны открыты)

    Note over B,S: WebSocket /api/stream
    B->>S: {kind: JoinGame, gameId: "B2Tj39Cr"}
    S-->>B: {kind: PlayerJoined, playersCount: 1}
    B->>S: POST /api/games/.../commit-code {"message":"alpha 2"}
    S-->>B: {move: {...}} (HTTP-ответ)
    S-->>B: {kind: GameEvent, event: SpymasterHint, move, redLeft, blueLeft} (WS, всем в комнате)
    B->>S: GET /api/games/.../agents/3/uncover
    S-->>B: {agent: {...}}
    S-->>B: {kind: GameEvent, event: AgentUncovered, ...} (WS)

    Note over B,S: цепочка игр
    B->>S: GET /api/games/create?dict=1&from=B2Tj39Cr
    S-->>B: {gameId: "kxBemjJJ"}
    S-->>B: {kind: JoinGame, gameId: "kxBemjJJ"} (WS игрокам СТАРОЙ игры)
```

Исходник: [`diagrams/client-server-sequence.mmd`](diagrams/client-server-sequence.mmd).

### Асинхронность и фоновые задачи

| Задача | Где | Период | Назначение |
|---|---|---|---|
| Очистка старых игр | `GamesService.beginOldGamesRemovingCycle()` | 1 час (рекурсивный `asyncDelay`) | Удалять игры, неактивные > 1 ч (весь цепочки — по дате последней **активной** игры цепочки) |
| Ping клиентов WS | `GamesGateway.beginClientsPingPongCycle()` | 10 сек | Держить соединения живыми за nginx (default `proxy_read_timeout` 30 c); при ошибке ping — отцепить игрока |
| Персистентность | `SIGINT`/`SIGTERM` → `storeGames()` | по сигналу | Записать `games.json` и выйти |
| Ретрай WS на клиенте | `GameService` (`retryWhen(errors => errors.pipe(delay(2000)))`) | 2 сек | Переподключение при обрыве |

Всё это — «вечные» рекурсивные промисы без `unref()`; для сервера это нормально, но
тестам/скриптам, импортирующим эти модули, придётся самим завершать процесс.

## 2.5. Обработка ошибок

Единый контур (подробнее — [04-backend.md](04-backend.md#47-обработка-ошибок)):

1. Бизнес-инварианты проверяются `assert.found/value/range` (`core/assert.ts`) →
   выбрасываются `http-errors` (404 Not Found / 400 Bad Request) с кодом из `ErrorCode`
   через `createGameError()` (гарантирует согласованность кода и сообщения).
2. `asyncJson()` ловит reject'ы async-контроллеров и передаёт их в `next(err)`.
3. `ErrorsController.onHttpError`: логирует (кроме помеченных `NO_LOG_ERROR`), в production
   удаляет `err.stack`, `HttpError` → `status + json(serializeError(err))`, иначе → 500 с
   общим сообщением.
4. Несанкционированные `/api/*` и `*.php` → 404 с `NO_LOG_ERROR` (не засоряют лог; проверено:
   это защита от сканеров).
5. На уровне процесса: `unhandledRejection`/`uncaughtException` только логируются, процесс
   **не** завершается (рискованно — см. [14](14-technical-debt.md)).

## 2.6. Кэширование

Специализированного кэширования нет. Фактически кэшируются:

- **Словари** — загружаются в память один раз при старте (`GamesService.loadDictionaries()`),
  далее отдаются из массива (включая `words_example` — 5 случайных слов на каждый запрос).
- **Игры** — всё состояние в `Map` в памяти; «кэш» по смыслу = само хранилище.
- **Метаданные сериализации** — `classInjection`/`enumInjector` и т.п. в `core/serialization.ts`
  кэшируют reflection-карту по конструкторам класса.
- HTTP-кэширования API нет: `helmet()` не добавляет cache-control заголовков для `/api/*`,
  `compression()` только сжимает ответы. Статика отдаётся `express.static`; в production-сборке
  Angular (`outputHashing: "all"` в `frontend/angular.json`) имена файлов хэшируются,
  поэтому браузер фактически кэширует статику по immutable-именам.

## 2.7. Логирование и мониторинг

- **Логгер** — собственная система `Logecom` (`server/src/core/logecom/`), middleware-конвейер:
  `ErrorFormatter → HttpFormatter → ObjectFormatter → ConsoleTransport`. Подробности —
  [modules/logecom.md](modules/logecom.md).
- **HTTP-журнал**: `expressLogMiddleware` + `HttpFormatter` печатают каждый запрос/ответ
  (метод, URL, статус, длительность, байты, IP, 4-символьный request-uid из
  `ExpressRequestContext`). Проверено в живом логе: `[bvZe] GET /api/games/create?dict=1 → 200 [1ms]`.
- **Мониторинг**: единственный endpoint — `GET /api/stat/info` (число WS-клиентов,
  счётчик сыгранных игр, uptime, версия git-коммита). Внешней метрики (Prometheus и т.п.) нет.

## 2.8. Что сознательно НЕ реализовано (и это архитектура)

- БД и внешнее хранилище — только память + файл-снимок.
- Аутентификация/авторизация/комнаты-пароли — нет (см. [10](10-authentication-and-security.md)).
- Очереди, шедулеры, cron — нет (только два рекурсивных цикла).
- API-версионирование — нет (версия билда есть в `/api/stat/info`, но маршруты не версионированы).
- Horizontal scaling, sticky sessions, graceful drain — нет.