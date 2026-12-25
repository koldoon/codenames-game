# 14. Технический аудит и долг

Проблемы **не исправлялись** — только зафиксированы. Для каждой указан подтверждающий код
и влияние. Severity: 🔴 блокер/риск данных, 🟠 заметный дефект, 🟡 мелочь/гигиена.

## 14.1. Архитектурные ограничения (осознанные, но нужно знать)

| # | Что | Где | Влияние |
|---|---|---|---|
| A1 | 🔴 Нет БД, всё в памяти одного процесса | `GamesService.games` (Map) | Невозможён horizontal scaling; потеря игр при не-graceful падении (макс. час); единственный инстанс — точка отказа |
| A2 | 🔴 Нет аутентификации/авторизации; роль `player` — на веру клиенту | `GamesService.getGameStatus`, `GamesController` | Любой знает `gameId` → видит всю доску (`?player=1`); шифровки за обе команды; honor system |
| A3 | 🟠 Нет команд как сущности; стороны чередуются автоматически | `GameModel.commitHint` | Нельзя играть честно двумя командами по сети; «капитан» любой стороны может водить любую |
| A4 | 🟡 `games.json` — единственный снимок, не атомарная запись, без расписания | `GamesService.storeGames/loadGames` | Повреждение при падении в момент записи; между снимками — до часа игр |
| A5 | 🟡 Значения `MessageKind`/`GameEventKind` зашиты в клиентах и в `games.json` (события) | `api/ws/game_messages.ts`, `model/game_log_item.ts` | Изменение enum-ов ломает совместимость без миграции |
| A6 | 🔴 **Источник прод-сборки утерян**: версия `39cc483-42`, образ `codenames:latest` от 2020-08-21; коммита `39cc483` нет в истории и на GitHub (API 422), source maps без `sourcesContent`. Ближайший источник — ветка `origin/mongodb-support` + малые отличия (`BUILD_NUMBER`, `global_errors_logger`, перенос `api/*` → `model/*`); Mongo/rooms-код в образе инертен — игра работает in-memory, как описано в документации | `docker inspect codenames` и осмотр кода контейнера на хосте `shark` (проверка 2026-12-25, детали — [11 §11.10](11-infrastructure-and-deployment.md)) | Прод нельзя воспроизвести точно; пересборка из master теряет малые отличия; для пропатчивания прода работать по скомпилированному коду контейнера |

## 14.2. Сломанные / нерабочие места (проверено)

| # | Что | Доказательство | Обход |
|---|---|---|---|
| B1 | 🔴 Тесты сервера не запускаются: `jest.config.js` требует `preset: 'ts-jest'`, но `ts-jest` удалён из devDependencies (незакоммиченное изменение) | `server/jest.config.js`; `git diff server/package.json` | `npm i -D ts-jest@^29` |
| B2 | 🔴 `docker-compose.yaml` нерабочий: context `.` + `dockerfile` с `ADD .` и `ENTRYPOINT node ./server/main.js` — пути не существуют в исходниках | `docker-compose.yaml`, `dockerfile` | использовать `dockerfile.staged` |
| B3 | 🟠 `npm run docker` / `build-docker` падают: `docker build ... dist` ищет `dist/Dockerfile`, которого нет | корневой `package.json`, содержимое `dist/` | `docker build -f dockerfile -t codenames-game dist` после `npm run build` |
| B4 | 🟠 Frontend-цели `test`/`e2e`/частично `lint` нерабочи: нет `karma.conf.js`, `tsconfig.spec.json`, `protractor.conf.js`, нет architect-цели `test` в `angular.json` | `frontend/angular.json`, `frontend/package.json` | не используются; при необходимости — восстановить конфиги |
| B5 | 🟡 `TEST_URL` в тестах по умолчанию `localhost:3000`, а сервер по умолчанию на 8095 | `server/test/game.test.ts`, `config.ts` | запускать сервер на 3000 или задавать `TEST_URL` |
| B6 | 🟡 Angular 9 (webpack 4) не собирается на Node ≥17 без `--openssl-legacy-provider` | версии в `frontend/package.json`; проверка на Node 24 | Node 12–13 (как в Docker) или NODE_OPTIONS |

## 14.3. Дефекты кода (конкретные)

| # | Что | Где | Детали |
|---|---|---|---|
| C1 | 🟠 `JSON.parse` в WS-обработчике без try/catch | `games_gateway.ts::onClientConnected` | некорректный JSON → исключение; процесс живёт только благодаря обработчику `uncaughtException`, сокет не закрывается |
| C2 | 🟠 `uncaughtException`/`unhandledRejection` только логируются, процесс продолжает работу | `application.ts` (конструктор) | возможное продолжение в неопределённом состоянии; лучше логировать + выходить, полагаясь на внешний супервизор (pm2 уже в зависимостях) |
| C3 | 🟠 Лог очистки всегда печатает `games_removed: 0` | `games_service.ts::beginOldGamesRemovingCycle` | `const gamesRemoved = 0` — счётчик никогда не инкрементится; метрика очистки бесполезна |
| C4 | 🟠 `GameFlowPanelComponent.updateGameLog`: `this.log[0].push(...)` без проверки | `game-flow-panel.component.ts` | работает только потому, что первое событие игры всегда шифровка; при ином порядке — TypeError |
| C5 | 🟡 `String(from)` при отсутствии query-параметра `from` даёт `"undefined"` | `games_controller.ts::createGame` | сервис ищет игру с id `"undefined"` и не находит — работает случайно, хрупко |
| C6 | 🟡 `Number(dict) \|\| 0` — молча подменяет некорректный индекс на 0 | `games_controller.ts::createGame` | опечатка в `dict` → первый словарь без ошибки |
| C7 | 🟡 `SpymasterHintInput` объявлен в `declarations` дважды | `app.module.ts` | безвредная опечатка |
| C8 | 🟡 `HttpLoadingStatusService.isLoading` типизирован как `BehaviorSubject(0)` (число), используется как boolean | `http-loading-status.service.ts`, шаблоны доски | враньё типов; работает из-за truthiness |
| C9 | 🟡 `GameService.uncoverAgent` оптимистично ставит `uncovered: false`, реальное значение приходит из WS | `game.service.ts` | кратковременная рассинхронизация состояния (мигание карточки у капитана) |
| C10 | 🟡 Replacer в `storeGames`: `(key == 'lastGame' \|\| key == 'rootGame' && value)` — разный precedence для двух ключей | `games_service.ts` | для `lastGame` нет проверки на null (на практике не null); путаница при чтении |
| C11 | 🟡 `lastModified` обновляется только при `uncoverAgent`, шифровки его не двигают | `game_model.ts` | «тихая» игра (только шифровки) может быть удалена по таймауту |
| C12 | 🟡 Мёртвый код: `define_nested_routes.ts`, `PingMessage`, ассеты `ubuntu-condensed`, зависимость `gsap`, `tsconfig.build.json` | см. [03-project-structure.md §3.4](03-project-structure.md) | усложняет чтение кода |
| C13 | 🟡 Тесты `game.test.ts` последовательно зависимы (общий `gameId`) и могут быть нестабильны (случайный агент) | `server/test/game.test.ts` | нельзя запустить/отладить отдельный тест |
| C14 | 🟡 `@types/jest@25` против `jest@29` | `server/package.json` | несогласованность версий (после незакоммиченного обновления) |

## 14.4. Дублирование и связанные зависимости

| # | Что | Где | Комментарий |
|---|---|---|---|
| D1 | 🟠 Контракты тащатся относительными путями `frontend → server/src/**` (11 файлов) | импорты в сервисах/компонентах | single source of truth (плюс), но frontend нельзя собрать без server-исходников; хрупкие пути из 5–7 уровней; при выносе в packages — рефакторинг |
| D2 | 🟡 Логика «сторона первого хода / чередование» продублирована: сервер (`GameModel`) и клиент (`GameFlowPanelComponent.nextHintSide`, `getOppositeSide`) | `game_model.ts`, `game-flow-panel.component.ts` | расхождение при изменении правил на одной стороне |
| D3 | 🟡 Ручная маппинг-логика доски в трёх местах: `getGameStatus` (сервер), `onGameStreamMessage` (клиент), `uncoverAgent` (клиент) | `games_service.ts`, `game.service.ts` | три источника правды о виде карточки; легко рассинхронизировать |
| D4 | 🟡 `bindClass` используется и на сервере, и на фронте (импорт из server/src в PageBoardComponent) | `page-board.component.ts` | инфраструктурная утилита серверного проекта стала частью клиентской сборки |

## 14.5. Устаревшее / deprecated

| # | Что | Версия | Комментарий |
|---|---|---|---|
| E1 | 🔴 Angular 9 | 9.1.3 (2020) | давно EOL; обновления Angular 9→19 нетронуты (dependabot-ветки заброшены) |
| E2 | 🟠 Node 12 в Docker-образах | `node:12`, `mhart/alpine-node:slim-12` | EOL; образы устарели |
| E3 | 🟠 tslint | ~6.1.2 | Angular официально рекомендовал переход на ESLint ещё в v9; `ng lint` использует tslint-билдер |
| E4 | 🟠 express 4 / ws 7 / helmet 3 | — | мажорно устарели (express 5, ws 8, helmet 7+); миграция нетривиальна (helmet API менялся) |
| E5 | 🟡 `rxjs@6` | сервер и клиент | rxjs 7+ изменил операторы/webSocket API |
| E6 | 🟡 `copy-node-modules@1.0.4` | — | нишевый пакет, мало поддерживаемый |
| E7 | 🟡 Protractor | ~5.4.4 | deprecated (разработка прекращена) |

## 14.6. Потенциальные узкие места / масштабирование

| # | Что | Где | Риск |
|---|---|---|---|
| F1 | 🟠 Нет rate limiting; создание игры — GET без лимитов | `games_controller.ts` | исчерпание памяти (игра ~25 карточек + события); простейший DoS |
| F2 | 🟠 `events` растёт неограниченно и целиком отдаётся в `/status` | `game_model.ts`, `games_service.ts` | на длинных играх/цепочках ответ раздувается; трафик и GC |
| F3 | 🟡 Цикл очистки рекурсивный, без `unref()` | `games_service.ts`, `games_gateway.ts` | для сервера ок; мешает импортировать модули в тесты/скрипты (процесс не завершится сам) |
| F4 | 🟡 Все WS-рассылки синхронны в одном потоке | `games_gateway.ts` | при большом числе игроков/игр — блокировка event loop (для текущего масштаба не критично) |
| F5 | 🟡 `shuffle-array` перемешивает массив маркеров на каждый `getRandomWords` | `local_dictionary_impl.ts` | O(n) на вызов; при словарях в сотни слов — незаметно |

## 14.7. Риски безопасности (сводно — детально в [10](10-authentication-and-security.md))

- 🟠 stack-трейсы в ответах при `NODE_ENV != production` (в т.ч. docker-compose без NODE_ENV);
- 🟠 отсутствие авторизации (A2) — главный «рычаг» для честной игры;
- 🟡 id игр не криптостойки (см. §10.2);
- 🟡 нет origin-check у WS;
- 🟡 CSP helmet 3.x × Google Fonts CDN — требует браузерной проверки.

## 14.8. Неочевидные решения (которые легко сломать)

1. **Порядок регистрации middleware/контроллеров** в `Application.bootstrap()` (404 →
   frontend → errors в конце). Новый API-роут после `FrontendController` работать не будет.
2. **Всегда `getActiveGame()`, а не прямое обращение к игре** — вся работа с цепочками
   опирается на этот метод; прямое чтение `games.get(id).board` даст состояние «старой» игры.
3. **Сортировка YAML по имени = индекс словаря** — переименование файла меняет `dict`.
4. **`PlayerType` сериализуется как число в URL** (`/player/0|1/board`, `?player=0|1`) —
   enum нельзя переименовывать в строки без поломки ссылок.
5. **`count=0` в шифровке означает 25** (не «ноль угадываемых») — контринтуитивно,
   зашито и в сервере, и в клиентском тексте ошибки («ЦИФРА от 0 до 9»).
6. **Роль `uncovered` у Regular не передаётся в REST-статусе** (поле отсутствует), а в WS
   вычисляется как `playerType === Spymaster` — при добавлении третьего представления легко
   рассинхронизировать.