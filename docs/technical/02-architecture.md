# 02. Архитектура системы

## 2.1. Общая схема

Система — классическое клиент-серверное приложение «один процесс на всё»:

```mermaid
flowchart LR
    subgraph Browser["Браузер (Angular 22 SPA)"]
        UI["Компоненты страниц<br/>(board / join / new-game / ...)"]
        RS["RoomService (singleton)<br/>+ socket.io-client"]
        DS["DictionariesService"]
        UI --> RS
        UI --> DS
    end

    subgraph Node["Процесс Node.js (один порт)"]
        direction TB
        subgraph HTTP["HTTP-слой (Express)"]
            MW["Middleware:<br/>helmet → compression →<br/>requestContext → requestId →<br/>expressLog"]
            DC["DictionariesController<br/>/api/dictionaries/*"]
            SC["StatController<br/>/api/stat/*"]
            NF["NotFoundController<br/>/api*, /*.php*"]
            FC["FrontendController<br/>static + SPA fallback"]
            EC["ErrorsController<br/>error handler"]
        end
        subgraph IO["Socket.IO-слой"]
            RG["RoomsGateway<br/>/socket.io/ (websocket + polling)"]
        end
        SVC["RoomsService<br/>RoomStore (InMemoryRoomStore)"]
        DICTSVC["DictionariesService"]
        MDL["Room / GameModel / LocalDictionaryImpl"]
        DC --> DICTSVC
        SC --> SVC
        SC -.clientsCount.-> RG
        RG --> SVC
        SVC --> MDL
        DICTSVC --> MDL
    end

    subgraph FS["Файловая система"]
        YAML[("dist/data/*.yaml<br/>словари (read-only при старте)")]
        JSON[("dist/data/rooms.json<br/>снимок при остановке")]
    end

    RS -- "HTTP /api/dictionaries" --> MW
    MW --> DC
    RS -- "socket.io /socket.io/" --> RG
    DICTSVC -- "loadDictionaries()" --> YAML
    SVC -- "saveAll() по SIGINT/SIGTERM" --> JSON
    FC -- "отдаёт dist/frontend" --> Browser
```

Исходники диаграмм: [`diagrams/system-architecture.mmd`](diagrams/system-architecture.mmd),
[`diagrams/component-diagram.mmd`](diagrams/component-diagram.mmd),
[`diagrams/backend-request-flow.mmd`](diagrams/backend-request-flow.mmd).

Ключевые следствия такой схемы:

1. **Один инстанс = вся система.** Состояние комнат в памяти, поэтому масштабирование
   горизонтально невозможно без внешнего хранилища (шов `RoomStore` под MongoDB —
   итерация 2, [16-rooms-and-socketio.md](16-rooms-and-socketio.md)).
2. **Фронтенд — «глупый» клиент.** Вся игровая логика, валидация и состояния на сервере.
   Клиент только отображает и отправляет намерения.
3. **Типы общие, рантайм раздельный.** Frontend импортирует интерфейсы/enum'ы напрямую из
   `server/src/**` по относительным путям. Это даёт автоматическую синхронизацию
   контрактов, но жёстко связывает сборки двух проектов (см. [14-technical-debt.md](14-technical-debt.md)).

## 2.2. Слои сервера и разделение ответственности

```
main.ts                 — композиция корня: логгер + Application
  └── Application       — bootstrap: express(), http.createServer, middleware, порядок инициализации модулей
        ├── Controllers — тонкий слой: маршруты + маппинг req→service, без логики
        │     DictionariesController / StatController
        │     FrontendController / NotFoundController / ErrorsController
        ├── Services    — бизнес-логика и состояние
        │     RoomsService        (комнаты, раунды, очистка, персистентность)
        │     DictionariesService (словари)
        │     RoomsGateway        (socket.io-розыгрыш событий, учёт подключений)
        │     RoomStore           (хранилище комнат; InMemoryRoomStore, шов под MongoDB)
        └── Model       — предметная модель и данные
              Room / GameModel / Agent / GameMove / GameEvent / Dictionary / LocalDictionaryImpl
core/                   — инфраструктурные утилиты (assert, serialization, bindClass, logecom, ...)
api/                    — контракты (интерфейсы запросов/ответов socket.io и REST, enum'ы ошибок)
```

Паттерны, реально используемые в коде:

| Паттерн | Где | Суть |
|---|---|---|
| **Ручной DI / конструкторная инъекция** | `Application.bootstrap()` | Все зависимости создаются в одном месте и передаются конструктором; контейнера нет |
| **Контракт инициализации `OnApplicationInit`** | `core/on_application_init.ts` | Каждый модуль сам регистрирует свои маршруты/подписки в `init()`; `Application.initModules()` awaits их по порядку |
| **Controller → Service** | все контроллеры | Контроллеры не содержат логики, только парсинг входных параметров |
| **Middleware-конвейер логгера** | `core/logecom/` | Цепочка `LogTranslator`-ов (форматтеры → транспорт), расширяемая без правок кода логирования |
| **Subject-шина событий** | `RoomsService.gameEvents$`, `playersChanged$`, `gameStarted$` | Сервис публикует доменные события, Gateway подписан и рассылает по socket.io |
| **Порт/адаптер хранилища** | `RoomStore` ↔ `InMemoryRoomStore` | Гейтвей и сервис работают только интерфейсом; бэкенд (память/MongoDB) подменяем |
| **Ack-конверт вместо HTTP-статусов** | `api/io/ack.ts` | Игровые запросы отвечают единым `{ok, data|error}` — ошибки в одном канале |
| **Assert-исключения** | `core/assert.ts` + `createGameError()` | Бизнес-инварианты выражены как утверждения, выбрасывающие `http-errors` (400/404); гейтвей превращает их в ack-ошибки |
| **Bind-class** | `core/bind_class.ts` | Привязка всех методов экземпляра к `this` (псевдо-DI без `.bind(this)` в callback'ах) |

## 2.3. Порядок инициализации (важен!)

`Application.bootstrap()` создаёт зависимости в порядке, учитывающем связи, затем подключает
middleware и вызывает `init()` модулей **строго в этом порядке**
(`server/src/app/application.ts`):

```
DictionariesService → RoomsService → RoomsGateway →
DictionariesController → StatController → NotFoundController → FrontendController → ErrorsController
```

Почему порядок значим:

- `RoomsService.init()` восстанавливает комнаты из `rooms.json` **до** того, как гейтвей
  начнёт принимать соединения (Express/io слушают порт только после `initModules`).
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

REST — только вспомогательный слой: `/api/dictionaries/index` (resolve страницы `room/new`)
и `/api/stat/info`. Контроллеры тонкие: распарсить параметры → вызвать сервис →
обернуть ответ в типизированный response-интерфейс (`api/http/*`). Асинхронные обработчики
обёрнуты в `asyncJson()` (`core/express/async_json.ts`), который пробрасывает ошибки в middleware-стек.

### Socket.IO (игровой API + push-события)

`RoomsGateway` поднимает socket.io-сервер поверх того же http-сервера (`/socket.io/`,
transports websocket+polling, heartbeat 25/20 с). Протокол — ack-запросы с клиенту и
push-события комнате (см. [06-api-reference.md](06-api-reference.md),
[16-rooms-and-socketio.md §16.4](16-rooms-and-socketio.md)):

- Клиент → сервер (каждый с ack): `room:create`, `room:join`, `room:new-game`,
  `game:uncover`, `game:hint`.
- Сервер → клиент: `room:state` (счётчик игроков), `game:started` (новый раунд,
  role-aware доска каждому сокету), `game:event` (раскрытие агента, шифровка, завершение
  игры — с актуальными `move`, `redLeft`, `blueLeft`).

Рассылка адресная: io-комнаты `room:<id>` (нативный механизм socket.io) + обратный
указатель `socketRooms: Map<socketId, roomId>` в гейтвее для очистки при disconnect.

### Жизненный цикл соединения (проверено живьём)

```mermaid
sequenceDiagram
    participant B as Браузер
    participant S as Сервер (Express/Socket.IO)

    Note over B,S: HTTP
    B->>S: GET /api/dictionaries/index
    S-->>B: {dictionaries: [...]}

    Note over B,S: Socket.IO /socket.io/
    B->>S: room:create {dictIndex: 0}
    S-->>B: ack {roomId: "aoE8LfGw"}
    B->>S: room:join {roomId, playerType: 1}
    S-->>B: ack {roomState, gameStatus} (доска role-aware)
    B->>S: game:hint {roomId, message: "alpha 2"}
    S-->>B: ack {move}
    S-->>B: game:event {event: SpymasterHint, ...} (всем в комнате)
    B->>S: game:uncover {roomId, index: 3}
    S-->>B: ack {agent}
    S-->>B: game:event {event: AgentUncovered, ...}

    Note over B,S: новый раунд в той же комнате
    B->>S: room:new-game {roomId}
    S-->>B: ack {gameStatus}
    S-->>B: game:started {gameStatus} (всем, доска role-aware)
```

Исходник: [`diagrams/client-server-sequence.mmd`](diagrams/client-server-sequence.mmd).

### Асинхронность и фоновые задачи

| Задача | Где | Период | Назначение |
|---|---|---|---|
| Очистка старых комнат | `RoomsService.beginRoomsCleanupCycle()` | 1 час (рекурсивный `asyncDelay`) | Удалять комнаты, неактивные > 1 ч (по `lastActivityAt`) |
| Heartbeat соединения | socket.io (встроен) | pingInterval 25 c / pingTimeout 20 c | Держать соединения живыми за nginx; самодельный ping-цикл старого гейтвея не нужен |
| Переподключение клиента | socket.io-client (встроен) | reconnectionDelay 2 c | После reconnect клиент заново шлёт `room:join` — ack = полный resync |
| Персистентность | `SIGINT`/`SIGTERM` → `store.saveAll()` | по сигналу | Записать `rooms.json` и выйти |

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

- **Словари** — загружаются в память один раз при старте (`DictionariesService.loadDictionaries()`),
  далее отдаются из массива (включая `words_example` — 5 случайных слов на каждый запрос).
- **Комнаты** — всё состояние в `RoomStore` в памяти; «кэш» по смыслу = само хранилище.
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
  `ExpressRequestContext`). Проверено в живом логе: `[bvZe] GET /api/dictionaries/index → 200 [1ms]`.
  Игровой трафик (socket.io) в HTTP-журнал не попадает — соединения и ошибки запросов
  логирует `RoomsGateway` (`Client connected/disconnected`, `Request failed: <code> <message>`).
- **Мониторинг**: единственный endpoint — `GET /api/stat/info` (число socket.io-клиентов,
  счётчик сыгранных игр, uptime, версия git-коммита). Внешней метрики (Prometheus и т.п.) нет.

## 2.8. Что сознательно НЕ реализовано (и это архитектура)

- БД и внешнее хранилище — только память + файл-снимок.
- Аутентификация/авторизация/комнаты-пароли — нет (см. [10](10-authentication-and-security.md)).
- Очереди, шедулеры, cron — нет (только два рекурсивных цикла).
- API-версионирование — нет (версия билда есть в `/api/stat/info`, но маршруты не версионированы).
- Horizontal scaling, sticky sessions, graceful drain — нет.