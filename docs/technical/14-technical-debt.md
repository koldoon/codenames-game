# 14. Технический аудит и долг

Проблемы **не исправлялись** — только зафиксированы. Для каждой указан подтверждающий код
и влияние. Severity: 🔴 блокер/риск данных, 🟠 заметный дефект, 🟡 мелочь/гигиена.

## 14.1. Архитектурные ограничения (осознанные, но нужно знать)

| # | Что | Где | Влияние |
|---|---|---|---|
| A1 | 🔴 Нет БД, всё в памяти одного процесса | `RoomStore` / `InMemoryRoomStore` (Map), `RoomsService` | Невозможен horizontal scaling (io-комнаты и комнаты — в памяти инстанса); потеря комнат при не-graceful падении (макс. час); единственный инстанс — точка отказа. Шов `RoomStore` под MongoDB — итерация 2 ([16 §16.6](16-rooms-and-socketio.md)) |
| A2 | 🔴 Нет аутентификации/авторизации; роль `playerType` — на веру клиенту | `RoomsGateway.onJoinRoom`, `RoomsService.getGameStatus` | Любой знает `roomId` → заходит «капитаном» и видит всю доску; шифровки за обе команды; honor system. Сохраняется из старой архитектуры (доверенная роль — tech debt итерации 1, [16 §16.8](16-rooms-and-socketio.md)) |
| A3 | 🟠 Нет команд как сущности; стороны чередуются автоматически | `GameModel.commitHint` | Нельзя играть честно двумя командами по сети; «капитан» любой стороны может водить любую |
| A4 | 🟡 `rooms.json` — единственный снимок, не атомарная запись, без расписания | `InMemoryRoomStore.saveAll/loadAll` | Повреждение при падении в момент записи; между снимками — до часа комнат. Presence игроков не сохраняется (reconnect = новая сессия) |
| A5 | 🟡 Значения `GameEventKind` зашиты в клиентах и в `rooms.json` (события) | `model/game_log_item.ts` | Изменение enum-ов ломает совместимость без миграции. (Старый `MessageKind` удалён вместе с ws-протоколом) |
| A6 | 🔴 **Источник прод-сборки утерян**: версия `39cc483-42`, образ `codenames:latest` от 2020-08-21; коммита `39cc483` нет в истории и на GitHub (API 422), source maps без `sourcesContent`. Ближайший источник — ветка `origin/mongodb-support` + малые отличия (`BUILD_NUMBER`, `global_errors_logger`, перенос `api/*` → `model/*`); Mongo/rooms-код в образе инертен — игра работает in-memory, как описано в документации | `docker inspect codenames` и осмотр кода контейнера на хосте `shark` (проверка 2026-12-25, детали — [11 §11.10](11-infrastructure-and-deployment.md)) | Прод нельзя воспроизвести точно; пересборка из master теряет малые отличия; для пропатчивания прода работать по скомпилированному коду контейнера. **С 2026-12-26 прод собран из ветки `rooms-socketio`** — источник актуален, пункт остаётся как история |
| A7 | 🟠 Клиент socket.io приложения зажат на `4.5.4` (установлен под алиасом `socket.io-client-app`) | `frontend/package.json` | Последняя версия с d.ts, парсящимся TypeScript 3.8 (Angular 9). С 4.6 типы используют variadic tuple types (TS ≥ 4.0). Обновление клиента блокировано апгрейдом Angular/TS; протокол v4 совместим, риск минимальный. Алиас обязателен: верхнее имя `socket.io-client` в node_modules принадлежит клиентскому бандлу karma (socket.io 2.1.1) — см. [12-development-guide §12.5](12-development-guide.md) |
| A8 | 🟡 `skipLibCheck: true` в серверном tsconfig | `server/tsconfig.json` | Добавлен при переходе на socket.io (типы engine.io рассчитаны на свежий `@types/node`, чем 12). Скрывает ошибки типизации в `.d.ts` зависимостей |

## 14.2. Сломанные / нерабочие места (проверено)

| # | Что | Доказательство | Обход |
|---|---|---|---|
| B1 | ~~🔴 Тесты сервера не запускаются: `jest.config.js` требует `preset: 'ts-jest'`, но `ts-jest` удалён из devDependencies~~ **исправлено** (ветка `tests`): `ts-jest@^29` + `@types/jest@^29` установлены, `npm test` работает | `server/package.json`, `server/test/` | — |
| B2 | 🔴 `docker-compose.yaml` нерабочий: context `.` + `dockerfile` с `ADD .` и `ENTRYPOINT node ./server/main.js` — пути не существуют в исходниках | `docker-compose.yaml`, `dockerfile` | использовать `dockerfile.staged` |
| B3 | 🟠 `npm run docker` / `build-docker` падают: `docker build ... dist` ищет `dist/Dockerfile`, которого нет | корневой `package.json`, содержимое `dist/` | `docker build -f dockerfile -t codenames-game dist` после `npm run build` |
| B4 | ~~🟠 Frontend-цели `test`/`e2e`/частично `lint` нерабочи~~ **исправлено, кроме e2e** (ветки `tests` + `lint-and-specs`): восстановлены `karma.conf.js`, `tsconfig.spec.json`, architect-цели `test` и `lint` в `angular.json` (из lint-таргета убран несуществующий `e2e/tsconfig.json`); `npm test` / `npm run test:ci` / `ng lint` работают. `e2e`/protractor не восстанавливались (осознанно) | `frontend/angular.json`, `frontend/karma.conf.js` | e2e — не восстанавливался |
| B5 | ~~🟡 `TEST_URL` в тестах по умолчанию `localhost:3000`, а сервер по умолчанию на 8095~~ **исправлено** (ветка `tests`): `game.test.ts` удалён; новые тесты поднимают сервер сами на эфемерном порту 127.0.0.1 | `server/test/helpers/test-app.ts` | — |
| B6 | 🟡 Angular 9 (webpack 4) не собирается на Node ≥17 без `--openssl-legacy-provider` | версии в `frontend/package.json`; проверка на Node 24 и Node 26 | `NODE_OPTIONS=--openssl-legacy-provider` (зашит в `dockerfile.staged` и CI) |

## 14.3. Дефекты кода (конкретные)

| # | Что | Где | Детали |
|---|---|---|---|
| C1 | ~~🟠 `JSON.parse` в WS-обработчике без try/catch~~ **исправлено** миграцией на socket.io | ~~`games_gateway.ts`~~ | Старый гейтвей удалён; socket.io сам парсит фреймы, некорректный клиент просто не подключится |
| C2 | 🟠 `uncaughtException`/`unhandledRejection` только логируются, процесс продолжает работу | `application.ts` (конструктор) | возможное продолжение в неопределённом состоянии; лучше логировать + выходить, полагаясь на внешний супервизор (прод: docker `--restart always`; pm2 удалён, декабрь 2026) |
| C3 | ~~🟠 Лог очистки всегда печатает `games_removed: 0`~~ **исправлено** | ~~`games_service.ts`~~ | Новый цикл (`RoomsService.beginRoomsCleanupCycle`) печатает фактическое число удалённых комнат |
| C4 | 🟠 `GameFlowPanelComponent.updateGameLog`: `this.log[0].push(...)` без проверки | `game-flow-panel.component.ts` | работает только потому, что первое событие игры всегда шифровка; при ином порядке — TypeError |
| C5 | ~~🟡 `String(from)` при отсутствии query-параметра `from` даёт `"undefined"`~~ **исправлено** | ~~`games_controller.ts`~~ | REST `create` удалён; в `room:create` нет параметра «предыдущая игра» вовсе |
| C6 | ~~🟡 `Number(dict) \|\| 0` — молча подменяет некорректный индекс на 0~~ **исправлено** | ~~`games_controller.ts`~~ | `room:create` берёт `dictIndex ?? 0` (только null/undefined → 0); мусорный индекс → ошибка `DictionaryNotFound` в ack |
| C7 | 🟡 `SpymasterHintInput` объявлен в `declarations` дважды | `app.module.ts` | безвредная опечатка |
| C8 | 🟡 `HttpLoadingStatusService.isLoading` типизирован как `BehaviorSubject(0)` (число), используется как boolean | `http-loading-status.service.ts`, шаблоны доски | враньё типов; работает из-за truthiness |
| C9 | 🟡 `RoomService.uncoverAgent` оптимистично ставит `uncovered: false`, реальное значение приходит из `game:event` | `room.service.ts` | кратковременная рассинхронизация состояния (мигание карточки у капитана); сохранено из старого `GameService` |
| C10 | ~~🟡 Replacer в `storeGames`: разный precedence для `lastGame`/`rootGame`~~ **исправлено** | ~~`games_service.ts`~~ | полей цепочки нет; `rooms.json` сериализуется без replacer'а (ссылочных полей не осталось) |
| C11 | ~~🟡 `lastModified` обновляется только при `uncoverAgent`, шифровки его не двигают~~ **исправлено** на уровне комнаты | `game_model.ts`, `rooms_service.ts` | cleanup теперь смотрит на `room.lastActivityAt`, который трогается и на шифровку, и на join/leave; `GameModel.lastModified` остался, но на удаление больше не влияет |
| C12 | 🟡 Мёртвый код: `define_nested_routes.ts`, ассеты `ubuntu-condensed`, `tsconfig.build.json` | см. [03-project-structure.md §3.4](03-project-structure.md) | `PingMessage` и зависимость `gsap` удалены; остальное — как было |
| C13 | ~~🟡 Тесты `game.test.ts` последовательно зависимы (общий `gameId`) и могут быть нестабильны (случайный агент)~~ **исправлено** (ветка `tests`): файл удалён; новые тесты изолированы, случайность детерминирована сидом (`test/helpers/random.ts`) | `server/test/` | — |
| C14 | ~~🟡 `@types/jest@25` против `jest@29`~~ **исправлено** (ветка `tests`): `@types/jest@^29` | `server/package.json` | — |

## 14.4. Дублирование и связанные зависимости

| # | Что | Где | Комментарий |
|---|---|---|---|
| D1 | 🟠 Контракты тащатся относительными путями `frontend → server/src/**` (11 файлов) | импорты в сервисах/компонентах | single source of truth (плюс), но frontend нельзя собрать без server-исходников; хрупкие пути из 5–7 уровней; при выносе в packages — рефакторинг |
| D2 | 🟡 Логика «сторона первого хода / чередование» продублирована: сервер (`GameModel`) и клиент (`GameFlowPanelComponent.nextHintSide`, `getOppositeSide`) | `game_model.ts`, `game-flow-panel.component.ts` | расхождение при изменении правил на одной стороне |
| D3 | 🟡 Ручная маппинг-логика доски в трёх местах: `getGameStatus` (сервер), `onGameEvent` (клиент, push `game:event`), `uncoverAgent` (клиент, ack) | `rooms_service.ts`, `room.service.ts` | три источника правды о виде карточки; легко рассинхронизировать |
| D4 | 🟡 `bindClass` используется и на сервере, и на фронте (импорт из server/src в PageBoardComponent) | `page-board.component.ts` | инфраструктурная утилита серверного проекта стала частью клиентской сборки |

## 14.5. Устаревшее / deprecated

| # | Что | Версия | Комментарий |
|---|---|---|---|
| E1 | 🔴 Angular 9 | 9.1.3 (2020) | давно EOL; обновления Angular 9→19 нетронуты (dependabot-ветки заброшены) |
| E2 | ~~🟠 Node 12 в Docker-образах~~ **исправлено** (ветка `node-upgrade`, 2026-12-27): `node:26-alpine` (LTS «Lithium»), `engines: >=26` в `server/package.json`, CI на Node 26; проверено 46 тестами, 22/22 smoke, персистентностью и graceful-остановкой | `dockerfile`, `dockerfile.staged`, `.github/workflows/tests.yml` | — |
| E3 | 🟠 tslint | ~6.1.2 | Angular официально рекомендовал переход на ESLint ещё в v9; `ng lint` использует tslint-билдер |
| E4 | 🟠 express 4 / helmet 3 | express ^4.22.3 (последняя 4.x) / helmet ^3.22.0 | мажорно устарели (express 5, helmet 7+); миграция нетривиальна (helmet API менялся). ws 7 удалён при переходе на socket.io 4 (актуален) |
| E5 | 🟡 `rxjs@6` | сервер и клиент | rxjs 7+ изменил операторы/webSocket API |
| E6 | 🟡 `copy-node-modules@1.0.4` | — | нишевый пакет, мало поддерживаемый |
| E7 | 🟡 Protractor | ~5.4.4 | deprecated (разработка прекращена) |
| E8 | ~~🟡 14 dev-only advisories в тулчейне сервера~~ **исправлено** (ветка `dev-deps-followup`, декабрь 2026): `npm update` в пределах диапазонов (lodash, brace-expansion, braces, flatted, picomatch, browserslist, @babel/core, ajv, micromatch, semver) + override `yargs-parser ^13.1.2` (yargs 12 + parser 13 проверены сборкой и smoke из dist); `npm audit` сервера — **0 vulnerabilities** | `server/package.json` + lock | тулчейн фронтенда (группа D) — открыт в рамках эпика Angular-мажора |

## 14.6. Потенциальные узкие места / масштабирование

| # | Что | Где | Риск |
|---|---|---|---|
| F1 | 🟠 Нет rate limiting; `room:create` — без лимитов | `rooms_gateway.ts` | исчерпание памяти (комната ~25 карточек + события); простейший DoS. В старой архитектуре было то же (GET `/api/games/create`) |
| F2 | 🟠 `events` растёт неограниченно и целиком отдаётся в ack `room:join` / push `game:started` (поле `log`) | `game_model.ts`, `rooms_service.ts` | на длинных играх payload раздувается; трафик и GC |
| F3 | 🟡 Цикл очистки рекурсивный, без `unref()` | `rooms_service.ts` | для сервера ок; тесты импортируют `RoomsService`, но **не вызывают `init()`** (без цикла) — обход есть, сам долг остаётся |
| F4 | 🟡 Все socket.io-рассылки синхронны в одном потоке | `rooms_gateway.ts` | при большом числе игроков/комнат — блокировка event loop (для текущего масштаба не критично) |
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
2. **Работа с комнатой — только через `RoomsService`**: `currentGame` меняется исключительно
   в `startNextRound` (первый раунд + последующие); прямое присваивание
   `room.currentGame = ...` из гейтвея/контроллера сломает историю и счётчик `gamesInRoom`.
3. **Сортировка YAML по имени = индекс словаря** — переименование файла меняет `dictionaryId`
   существующих комнат.
4. **`PlayerType` сериализуется как число в URL** (`/room/:id/player/0|1/board`) и в
   `room:join` — enum нельзя переименовывать в строки без поломки ссылок и протокола.
5. **`count=0` в шифровке означает 25** (не «ноль угадываемых») — контринтуитивно,
   зашито и в сервере, и в клиентском тексте ошибки («ЦИФРА от 0 до 9»).
6. **Роль `uncovered` у Regular не передаётся в `GameStatus`** (поле отсутствует), а в push
   `game:event` вычисляется как `playerType === Spymaster` — при добавлении третьего
   представления легко рассинхронизировать.
7. **Клиент socket.io приложения pinned на `4.5.4` под алиасом `socket.io-client-app`**
   (см. A7): `^4.x` сломает сборку (типы 4.6+ не парсятся TypeScript 3.8 Angular 9),
   а переименование импорта в `socket.io-client` сломает тесты karma (клиент EIO=4
   против сервера EIO=3) — см. [13-testing §13.3](13-testing.md).