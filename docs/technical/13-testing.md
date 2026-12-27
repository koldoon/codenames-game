# 13. Тестирование

## 13.1. Фактическое состояние

| Слой | Фреймворк | Состояние |
|---|---|---|
| Сервер | Jest 29 + ts-jest 29 | ✅ работает: 6 suite / 46 тестов, `npm test` из `server/` (~1 с) |
| Клиент | Karma 5 + Jasmine 3.5 (headless Chrome) | ✅ работает: 49 тестов (`RoomService` + компоненты `PageBoard`/`PageJoin`/`PageStart`), `npm test` / `npm run test:ci` из `frontend/` |
| E2E | — | ручная браузерная проверка ([16 §16.9](16-rooms-and-socketio.md)) + golden-протокольные тесты |
| CI | GitHub Actions | ✅ `.github/workflows/tests.yml`: серверные и клиентские тесты на push в master и на каждый PR |

Историческая справка: до декабря 2026 серверные тесты не запускались
(`ts-jest` удалён при модернизации jest 25→29, B1/C14), а интеграционный
`game.test.ts` целил в удалённый REST-API эпохи «цепочек игр». Клиентский контур
(Karma/Jasmine) был нерабочей заготовкой Angular 9 (B4). Оба контура починены
и переписаны под комнаты + socket.io (ветка `tests`).

## 13.2. Серверные тесты

### Структура

```
server/test/
├── game-model.test.ts        юнит-тесты GameModel: правила игры
│                             (стороны, шифровки, вскрытия, завершение, убийца)
├── rooms-service.test.ts     юнит-тесты RoomsService: жизненный цикл комнаты,
│                             последовательные раунды, коды ошибок, роли, listStale
├── room-store.test.ts        round-trip rooms.json: saveAll/loadAll, восстановление
│                             GameModel через serialization.extract, играбельность
│                             восстановленной комнаты, gamesHistory
├── serialization.test.ts     serialization.extract: примитивные мапперы, инстанс класса
├── protocol.test.ts          golden wire-протокол против живого сервера (20 шагов)
├── protocol-record.test.ts   рекордер эталона (RECORD_PROTOCOL=1)
├── helpers/
│   ├── random.ts             детерминированный Math.random: очередь значений
│   │                         или сидированный xorshift32
│   ├── socket.ts             клиент: connect (websocket/polling), emitAck,
│   │                         nextEvent/nextEvents (ожидание push'ей)
│   ├── test-app.ts           живой сервер на эфемерном порту 127.0.0.1:
│   │                         фикс-словари, временный rooms.json,
│   │                         RoomsService.init() НЕ вызывается
│   ├── full-game-scenario.ts сценарий полной игры (общий для рекордера и теста)
│   └── golden.ts             ProtocolStep, маскировка волатильных полей
└── fixtures/
    ├── dictionaries/         1-alpha.yaml, 2-beta.yaml — детерминированные наборы слов
    └── protocol/full-game.json   эталон протокола (seed + 20 шагов)
```

### Как запускать

```bash
cd server
npm test              # весь набор (~1 с, без внешнего сервера)
npm run test:watch    # watch-режим
npm run test:record   # перезаписать эталон протокола (только осознанно!)
```

Внешний сервер не нужен: `helpers/test-app.ts` поднимает настоящий
http + socket.io сервер на эфемерном порту (параллельные suite'ы не конфликтуют),
словари — из `fixtures/dictionaries`, `rooms.json` — во временном файле.
`RoomsService.init()` сознательно не вызывается: без обработчиков SIGTERM,
без цикла очистки (см. F3 в [14-technical-debt.md](14-technical-debt.md)) —
модули импортируются в тестах безопасно.

### Детерминированность

- Случайность игровой логики — `Math.random` в трёх местах: `generateId` (id),
  стартовая сторона хода (`GameModel.createRandomizedAgentsSidesList`),
  перемешивание доски (`shuffle-array`). `helpers/random.ts` перехватывает
  глобальный `Math.random` (очередь значений или сидированный xorshift32).
- sid socket.io **не** зависит от `Math.random` (crypto.randomBytes в base64id) —
  серверный путь полностью воспроизводим между прогонами и процессами.
- Волатильные id (комнаты, игры) в эталоне маскируются в `<id>`; таймстампы
  в payload'ы не попадают (`GameStatus`/`roomState` — чистые данные).
- Проверено: повторный `npm run test:record` даёт байт-идентичный файл.

### Что покрыт golden-протокол (20 шагов)

1. `room:create` (websocket) → ack `{ok, data:{roomId}}`;
2. вход капитана (role-aware доска: реальные стороны, `uncovered`);
3. вход напарника (polling-транспорт; стороны скрыты → `UNKNOWN`, без `uncovered`);
   капитану уходит `room:state` (счётчик игроков);
4. шифровка капитана → ack с `move`; напарнику push `game:event`;
5. вскрытие своей карты → ack + `game:event` обоим;
6. ошибка повторного вскрытия → ack-конверт `{ok:false, error:{code, message}}`;
7. финальная шифровка → вскрытие убийцы → `GameFinished`
   (два push'а на сокет: `AgentUncovered` + `GameFinished` c `sideWinner`);
8. новый раунд в той же комнате → `room:new-game` ack + `game:started`
   каждому сокету индивидуально (role-aware доска), `gamesInRoom` 1→2;
9. уход напарника → `room:state` капитану (playersCount 1);
10. resync: новая сессия входит в ту же комнату → полный снапшот в ack.

### Политика перезаписи эталона

Эталон — контракт wire-протокола (имена событий, состав полей, значения enum'ов,
порядок push'ей, форма ack-конверта). Перезаписывается **только** как часть
осознанного изменения протокола и ревьюится вместе с кодом: клиент жёстко
типизирован теми же `api/io/room_messages.ts` ([16 §16.4](16-rooms-and-socketio.md)),
а сохранённые в `rooms.json` события — совместимостью с итерацией 2.

## 13.3. Клиентские тесты

### Структура и запуск

- `frontend/karma.conf.js` + `frontend/tsconfig.spec.json` + architect-цели `test` и
  `lint` в `angular.json` (builder `@angular-devkit/build-angular:karma`) — восстановлены
  в ветках `tests` + `lint-and-specs` (долг B4 закрыт, кроме e2e/protractor).
- `frontend/src/test.ts` — стандартный karma-bootstrap (`require.context('./', true,
  /\.spec\.ts$/)`): все `*.spec.ts` подхватываются автоматически.
- Спеки (49 тестов суммарно):
  - `src/app/services/room.service.spec.ts` (28) — контракт `RoomService` с сервером:
    запросы (событие/payload/ack-конверт), push'и (`room:state`, `game:started`,
    `game:event`), resync после reconnect, debounce-индикатор соединения, реакции
    на ошибки (404-навигация, snackbar'и, reject промисов);
  - `src/app/components/page-board/page-board.component.spec.ts` (14) — ключевой
    игровой экран: join из маршрута, бейдж непрочитанного журнала, сценарий
    «новый раунд» (завершённая игра → сразу; активная → диалог подтверждения),
    адаптивный размер карточек, отписка при ngOnDestroy;
  - `src/app/components/page-join/page-join.component.spec.ts` (5) и
    `src/app/components/page-start/page-start.component.spec.ts` (2) — навигация
    и копирование ссылки.

  Компоненты инстанцируются через `TestBed.runInInjectionContext(() => new X())`
  с моками-провайдерами (inject()-зависимости резолвятся из контекста инъекции
  тестового модуля); шаблоны не рендерятся — это уровень ручной/E2E проверки
  ([16 §16.9](16-rooms-and-socketio.md)).

```bash
cd frontend
npm test        # открытый Chrome, watch
npm run test:ci # headless, --watch=false (CI)
```

Realtime-соединение в тестах не используется: шов
`RoomService.createSocket()` (protected-метод) подменяется в spec'е фейком —
минимальное подмножество `Socket` (`on`/`emit` + имитация push'ов и ack).

### Грабли, о которых нужно знать (проверено вживую, декабрь 2026)

1. **Алиас `socket.io-client-app` эпохи Angular 9 больше не нужен (убран в
  эпике Angular 9→22).** Тогда socket.io-сервер karma 5 (v2.1.1, EIO=3) отдавал
   браузеру клиентский бандл `socket.io.js` из верхнего
   `node_modules/socket.io-client`, и клиент приложения 4.5.4 (EIO=4) ломал
   handshake karma. Сейчас karma 6.4 (socket.io 4.x, EIO=4) отдаёт свой клиент,
   а верхний `socket.io-client` 4.8.4 совпадает по EIO — конфликта нет
   (проверено: 49/49 тестов и смоук-протокол 22/22). Импорты — прямой
   `from 'socket.io-client'`.
2. **Не добавлять в karma-лаунчеры свой `--user-data-dir`.** ETag у
   `/socket.io/socket.io.js` — версия пакета socket.io (не содержимого бандла):
   при смене версии браузера с фиксированным профилем отдаётся устаревший бандл
   из HTTP-кеша. karma-chrome-launcher и так создаёт свежий temp-профиль на запуск.
3. `@types/jasmine@3.5` (версия Angular 9-эпохи) не содержит `toHaveLength` и
   `test()` как псевдоним `it()` — в spec'ах используйте `it()` и `.length` + `toBe()`.

### Что не покрыто на клиенте

- `e2e`/protractor — удалены из зависимостей в эпике Angular 9→22 (мёртвая
  заготовка Angular 9; ручная проверка — [16 §16.9](16-rooms-and-socketio.md)).
- Линт — скрипт `lint` = `eslint src` (`.eslintrc.json`); цель `lint` в
  `angular.json` не используется (tslint-эпоха).
- Компоненты (page-board и др.) — без spec'ов; логика доски частично проверяется
  серверными golden-тестами (role-aware статусы), клиентская — только через
  ручную проверку.

## 13.4. Покрытие (ранжировано по риску)

1. **`GameModel`** (правила игры) — ✅ юнит-тесты: канонное распределение сторон,
   count=0 → 25 слов, чередование сторон, исчерпание count, убийца, все-агенты-раскрыты,
   повторные/внедосочные вскрытия, отклонения после завершения.
2. **`RoomsService`** — ✅ юнит-тесты: создание комнаты (оба фикс-словаря), join/leave
   (resync-safe замена сессии по socketId), коды ошибок (`RoomNotFound`,
   `GameNotFinished`, `UncoverNotAllowed`, `WrongSpymasterHint`, `GameIsFinished`),
   раунды и `gamesHistory`, role-aware `getGameStatus`, `listStale`.
3. **`RoomsGateway`** — ✅ golden-протокол (см. выше): ack-контракты, push'и,
   role-aware доска, resync, оба транспорта.
4. **Восстановление из `rooms.json`** — ✅ round-trip-тесты: доска/ход/события/счётчики
   восстанавливаются, `currentGame` — настоящий `GameModel`, presence не хранится,
   комната играбельна после рестарта, `gamesHistory` переживает round-trip;
   повреждённый файл не роняет старт. Сам путь SIGTERM-снапшота не автоматизирован
   (проверялся вручную при миграции и на проде).
5. **Обработка ошибок** (assert-контур, коды, ack-форматы) — ✅ коды в юнит-тестах
   сервисов + конверт `{ok:false}` в golden.
6. **Цикл очистки комнат** — ⚠ частично: `listStale`/`delete` покрыты, сам
   интервальный цикл не запускается в тестах (см. F3).
7. **Frontend** — ✅ `RoomService` (28 тестов на фейковом сокете: запросы и
   ack-конверт, push'и, resync, debounce-индикатор, реакции на ошибки) +
   компоненты `PageBoard` (14), `PageJoin` (5), `PageStart` (2). Остальные
   страницы (`page-new-game`, `page-rules`, `page-error`) — статический контент,
   без логики; template-рендеринг — уровень ручной проверки (§16.9).
8. **`DictionariesService`** — ✅ косвенно: фикс-словари загружаются в каждом тесте,
   выбор словаря по `dictionaryId` проверен.

## 13.5. Рекомендации по развитию

- **Frontend-компоненты**: при необходимости — spec'и на `page-board` (роль-зависимое
  отображение доски, сброс на месте при `game:started`); потребует TestBed + моков
  `RoomService`.
- **SIGTERM-персистентность**: автоматизируется spawn'ом дочернего процесса
  (start → SIGTERM → restart → проверка); пока закрыто round-trip-тестами
  `InMemoryRoomStore` + ручными проверками.
- **Rate limiting** (F1): при реализации — сразу тест на превышение лимита.
- **CI**: гоняются серверные и клиентские тесты; при желании добавить job сборки
  (`ng build --configuration production` + `tsc` сервера) как проверку билдопригодности.