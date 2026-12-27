# 03. Структура проекта

## 3.1. Дерево репозитория (с назначениями)

```
codenames-game/
├── package.json              # корневой скрипт-оркестратор (install/build/start/docker)
├── package-lock.json         # пустой lock (только метаданные корневого пакета)
├── README.md                 # инструкции запуска (англ.), ссылка на прод
├── LICENSE                   # AGPL-3.0 (но package.json говорит "GPL 3.0", server — "UNLICENSED")
├── dockerfile                # образ из готового dist/ (контекст должен быть dist/)
├── dockerfile.staged         # multi-stage: сборка из исходников → рантайм-образ (рабочий)
├── docker-compose.yaml       # сервис codenames-game (в текущем виде сломан, см. §11)
├── .dockerignore             # node_modules-*
├── .gitignore                # dist, games.json, node_modules, .idea и т.п.
│
├── data/                     # ИСХОДНИКИ словарей (копируются в dist/data при build)
│   ├── 1-gaga.yaml           # "GaGa Games Standard" — 400 слов (стандартный набор)
│   ├── 2-denull.yaml         # "DeNULL" — 684 слова (расширенный)
│   └── 3-adult.yaml          # "Пошлятинка 18+" — 399 слов, warn: true (18+)
│
├── dist/                     # АРТЕФАКТ СБОРКИ (gitignored, не в git)
│   ├── server/               # скомпилированный сервер + скопированный node_modules + version
│   ├── frontend/             # собранный Angular (создаётся ng build)
│   └── data/                 # копии YAML + rooms.json (создаётся в рантайме)
│
├── server/                   # СЕРВЕР (npm-проект "codenames-server")
│   ├── package.json          # зависимости, скрипты build/start/lint/format
│   ├── package-lock.json
│   ├── jest.config.js        # preset: ts-jest (но ts-jest не установлен!)
│   ├── tsconfig.json         # strict, es2017, outDir ../dist/server, exclude test
│   ├── tsconfig.build.json   # extends tsconfig (не используется скриптами)
│   ├── .eslintrc.js          # @typescript-eslint/recommended + prettier
│   ├── .prettierrc           # singleQuote, tabWidth 4, printWidth 110
│   ├── src/
│   │   ├── main.ts           # ТОЧКА ВХОДА: логгер + new Application(port)
│   │   ├── root.ts           # export const appRoot = __dirname
│   │   ├── config.ts         # единственная точка чтения process.env
│   │   ├── app/
│   │   │   ├── application.ts        # bootstrap: express+http+socket.io, DI, порядок init()
│   │   │   ├── controller/
│   │   │   │   ├── dictionaries_controller.ts # /api/dictionaries/index
│   │   │   │   ├── stat_controller.ts         # /api/stat/info
│   │   │   │   ├── frontend_controller.ts     # static + SPA fallback '/*'
│   │   │   │   ├── not_found_controller.ts    # 404 для /api* и *.php
│   │   │   │   └── errors_controller.ts       # глобальный error handler
│   │   │   └── service/
│   │   │       ├── rooms_service.ts        # ЯДРО: комнаты, раунды, очистка, rooms.json
│   │   │       ├── rooms_gateway.ts        # socket.io /socket.io/: запросы с ack + push-события
│   │   │       ├── room_store.ts           # RoomStore + InMemoryRoomStore (шов под MongoDB)
│   │   │       └── dictionaries_service.ts # загрузка *.yaml из data/
│   │   ├── model/
│   │   │   ├── room.ts                # Room: players, currentGame, gamesHistory, gamesInRoom
│   │   │   ├── game_model.ts          # GameModel: доска, ходы, правила раунда
│   │   │   ├── agent.ts               # интерфейс карточки {index,name,side,uncovered}
│   │   │   ├── agent_side.ts          # enum Side {UNKNOWN,RED,BLUE,ASSASSIN,NEUTRAL}
│   │   │   ├── player_side.ts         # type PlayerSide = RED | BLUE
│   │   │   ├── game_move.ts           # интерфейс хода {hint,count,side,isFinished,isInited}
│   │   │   ├── game_log_item.ts       # GameEvent union + enum GameEventKind
│   │   │   ├── dictionary.ts          # интерфейс Dictionary
│   │   │   └── local_dictionary_impl.ts # загрузка YAML-словаря
│   │   ├── api/                  # контракты (типы) socket.io/REST
│   │   │   ├── api_error.ts           # enum ErrorCode + ErrorMessage
│   │   │   ├── game_status.ts         # интерфейс GameStatus (role-aware статус раунда)
│   │   │   ├── dictionary_description.ts
│   │   │   ├── player_type.ts         # enum PlayerType {Regular, Spymaster}
│   │   │   ├── http/                  # dictionaries_index_response.ts (единственный REST-контракт)
│   │   │   └── io/                    # ack.ts (ack-конверт) + room_messages.ts (IoEvent + payload'ы)
│   │   └── core/               # инфраструктура
│   │       ├── assert.ts              # found/value/range → http-errors
│   │       ├── create_game_error.ts   # [code, message] из ErrorCode
│   │       ├── serialization.ts       # extract() — десериализация в типизированные объекты
│   │       ├── serialize_error.ts     # flat-копия свойств ошибки
│   │       ├── bind_class.ts          # bind всех методов экземпляра
│   │       ├── generate_id.ts         # короткий случайный id (не crypto)
│   │       ├── async_delay.ts         # promise-delay
│   │       ├── is_primitive.ts        # value !== Object(value)
│   │       ├── no_log_error.ts        # маркер "не логировать"
│   │       ├── on_application_init.ts # контракт init()
│   │       ├── express/
│   │       │   ├── async_json.ts      # обёртка async-контроллеров
│   │       │   ├── define_nested_routes.ts  # МЁРТВЫЙ КОД (не используется)
│   │       │   └── context/           # ExpressRequestContext + request id/uid
│   │       └── logecom/               # собственная система логирования
│   │           ├── logecom.ts         # синглтон-конвейер LogTranslator
│   │           ├── logger.ts          # Logger(category) → log/debug/info/warn/error/fatal
│   │           ├── log_entry.ts / log_level.ts / log_translator.ts
│   │           └── translators/       # error_formatter, http_formatter, object_formatter,
│   │                                  # console_transport, string_mapper
│   └── test/
│       ├── game.test.ts        # ИНТЕГРАЦИОННЫЙ тест против живого сервера (TEST_URL)
│       └── serialization.test.ts  # юнит-тест extract()
│
└── frontend/                 # КЛИЕНТ (npm-проект "codenames-game-frontend", Angular 22)
    ├── package.json          # ng serve/build/test; lint = eslint src
    ├── angular.json          # build → ../dist/frontend, AOT, production-конфиг
    ├── tsconfig.json / tsconfig.app.json
    ├── .eslintrc.json        # @angular-eslint 21 + @typescript-eslint 8 (eslintrc)
    ├── proxy.conf.json       # dev-proxy: /api/* и /socket.io/* → http://127.0.0.1:4000
    ├── browserslist
    └── src/
        ├── main.ts / polyfills.ts / index.html / styles.scss / test.ts
        ├── environments/     # environment.ts (dev) / environment.prod.ts
        ├── assets/fonts/     # ubuntu-condensed (НЕ используется)
        └── app/
            ├── app.module.ts               # декларации, импорты Material, провайдеры
            ├── app-routing.module.ts       # маршруты (см. 05-frontend.md)
            ├── app-routing-navigation.service.ts  # единая точка форматирования маршрутов
            ├── app.component.ts            # <router-outlet>
            ├── services/
            │   ├── room.service.ts         # ГЛАВНЫЙ СЕРВИС: socket.io, ack-запросы, resync
            │   ├── dictionaries.service.ts # /api/dictionaries/index
            │   ├── dictionaries.resolve.ts # route resolve для room/new
            │   ├── http-loading-status.service.ts      # счётчик активных запросов
            │   └── http-loading-status.interceptor.ts  # HTTP-interceptor
            └── components/
                ├── page-start/             # стартовая страница
                ├── page-new-game/          # выбор словаря
                ├── page-join/              # выбор роли + копирование ссылки
                ├── page-board/             # игровая доска
                │   ├── agent-card/         # карточка агента
                │   ├── game-flow-panel/    # "вести из Центра" + форма шифровки
                │   │   ├── log-item/       # запись журнала
                │   │   └── spymaster-form-field/  # поле ввода шифровки
                │   └── new-game-confirm-popup/  # диалог подтверждения
                ├── page-error/             # страница ошибки (404/500)
                └── page-rules/             # правила игры
```

## 3.2. Артефакты сборки (`dist/`)

`npm run build` (корневой) выполняет:

1. `server`: `prebuild` (rimraf `dist/server`, `dist/data`) → `tsc` → `copy-node-modules`
   (копирует `server/node_modules` → `dist/server/node_modules`) → `postbuild`:
   `cp -R ./data ./dist/` + `git rev-parse --short HEAD > ./dist/server/version`.
2. `frontend`: `ng build --configuration production` → `dist/frontend` (индексируемый AOT-бандл,
   `outputHashing: "all"`, fileReplacements environment → environment.prod).

Итоговый `dist/` самодостаточен: `node dist/server/main.js` поднимает API **и** раздаёт
`dist/frontend` (через `FrontendController`, корень — `appRoot/../frontend`). Файл
`dist/server/version` читается `Application` в конструкторе и отдаётся в `/api/stat/info`.

`dist/` в `.gitignore`; в репозитории его нет (локально лежит устаревшая сборка от 2023 г.
с версией `441e350` = текущий HEAD).

## 3.3. Отображение «исходники → рантайм»

| Источник | Назначение в рантайме |
|---|---|
| `server/src/**` → `dist/server/**` | CommonJS-код сервера |
| `server/node_modules` → `dist/server/node_modules` | рантайм-зависимости внутри артефакта |
| `data/*.yaml` → `dist/data/*.yaml` | словари; `DictionariesService.dataDir = appRoot/../data` |
| `dist/data/rooms.json` | создаётся только в рантайме (SIGINT/SIGTERM), в git не попадает |
| `frontend/dist` → `dist/frontend` | статика + SPA, раздаётся `FrontendController` |

## 3.4. Файлы-«осиротевшие» (не используются)

Проверено поиском ссылок в коде:

- `server/src/core/express/define_nested_routes.ts` — функция `defineNestedRoutes()`
  не импортируется нигде.
- `frontend/src/assets/fonts/ubuntu-condensed*` — не импортируются ни одним SCSS/TS
  (единственная ссылка — внутри самого `ubuntu-condensed.css`).
- ~~`gsap` в `frontend/package.json`~~ — удалён из зависимостей (декабрь 2026).
- `server/tsconfig.build.json` — ни один скрипт его не упоминает.
- `PingMessage` (`api/ws/game_messages.ts`) — определён, но никогда не отправляется
  (сервер использует protocol-level `ws.ping()`).