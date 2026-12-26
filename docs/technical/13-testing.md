# 13. Тестирование

## 13.1. Фактическое состояние

| Слой | Фреймворк | Состояние |
|---|---|---|
| Сервер | Jest 29 + ts-jest 29 | ✅ работает: 6 suite / 46 тестов, `npm test` из `server/` (~1 с) |
| Клиент | Jasmine/Karma (заготовки в devDeps) | ❌ 0 spec-файлов, нет цели `test` в `angular.json`, нет `karma.conf.js` (B4) |
| E2E | — | ручная браузерная проверка ([16 §16.9](16-rooms-and-socketio.md)) + golden-протокольные тесты |
| CI | GitHub Actions | ✅ `.github/workflows/tests.yml`: серверные тесты на push в master и на каждый PR |

Историческая справка: до декабря 2026 серверные тесты не запускались
(`ts-jest` удалён при модернизации jest 25→29, B1/C14), а интеграционный
`game.test.ts` целил в удалённый REST-API эпохи «цепочек игр». Контур починен
и переписан под комнаты + socket.io (ветка `tests`).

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

- `frontend/src/test.ts` — стандартный karma-bootstrap (`require.context('./', true,
  /\.spec\.ts$/)`), но spec-файлов нет, а `angular.json` не содержит architect-цели
  `test` (есть только `build`, `serve`, `extract-i18n`, `lint`). `npm test` /
  `npm run e2e` из `frontend/package.json` — нерабочие остатки шаблона Angular 9.
- Цель `lint` в `angular.json` ссылается на `tsconfig.spec.json`, которого нет →
  `ng lint` тоже, вероятно, сломан (требует проверки запуском).
- Самая сложная точка клиента — `RoomService` (resync через повторный `room:join`,
  разбор ack-ошибок, обработка `game:started`/`game:event`) — не покрыта ничего.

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
7. **Frontend** (`RoomService`) — ❌ не покрыт ничего.
8. **`DictionariesService`** — ✅ косвенно: фикс-словари загружаются в каждом тесте,
   выбор словаря по `dictionaryId` проверен.

## 13.5. Рекомендации по развитию

- **Frontend**: юнит-тесты `RoomService` на моках socket-клиента — потребует
  восстановления цели `test` в `angular.json` + karma-конфига (B4); Angular 9
  на современном Node — только через `NODE_OPTIONS=--openssl-legacy-provider` (B6).
- **SIGTERM-персистентность**: автоматизируется spawn'ом дочернего процесса
  (start → SIGTERM → restart → проверка); пока закрыто round-trip-тестами
  `InMemoryRoomStore` + ручными проверками.
- **Rate limiting** (F1): при реализации — сразу тест на превышение лимита.
- **CI**: сейчас гоняются только серверные тесты; после починки фронтенд-контура
  (B4) добавить job с `ng test` (headless Chrome) и, при желании, сборку.