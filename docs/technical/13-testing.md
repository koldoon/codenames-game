# 13. Тестирование

## 13.1. Фактическое состояние

| Слой | Фреймворк | Тесты | Статус |
|---|---|---|---|
| Сервер | Jest 29 + ts-jest (конфиг) | 2 файла, 7 тестов | **не запускаются как есть** (см. §13.2) |
| Клиент | Jasmine/Karma (в devDeps) | **0 spec-файлов** | нет цели `test` в `angular.json`, нет `karma.conf.js` — нерабочая заготовка |
| E2E | Protractor (в devDeps) | нет | нет `protractor.conf.js`, нет каталога `e2e/` — нерабочая заготовка |
| CI | — | — | отсутствует полностью |

## 13.2. Серверные тесты

### Что есть

**`server/test/game.test.ts` — интеграционный тест против живого сервера.** ⚠ **Устарел**:
писался против REST-API эпохи «цепочек игр» (`/api/games/*`), удалённого при переходе
на комнаты+socket.io (декабрь 2026). Требуется переписать под socket.io-протокол
([16-rooms-and-socketio.md](16-rooms-and-socketio.md)); на момент миграции тесты и так
не запускались (B1: `ts-jest` не установлен). Историческое описание (для понимания
старого контракта):

| Тест | Что проверял |
|---|---|
| `Stat <url>` | просто печатает ответ `/api/stat/info` (информация о тестовом окружении) |
| `New game` | `GET /api/games/create` возвращает string `gameId` |
| `Get captains board` | `GET /status?player=1` отдаёт игру |
| `Board configuration` | 25 карточек; 1 ASSASSIN, 7 NEUTRAL, BLUE 8–9, RED 8–9; стороны RED≠BLUE; `redLeft/blueLeft` совпадают с подсчётом по доске; игра не завершена |
| `Commit code in general` | `POST commit-code {"message":"Allegra 8"}` → `move: {hint:'Allegra', count:9, isInited:true, isFinished:false}` |
| `Uncover the agent` | случайный индекс; ответ содержит имя из доски, реальную сторону, `uncovered:true` |
| `Commit code zero` | `{"message":"Joy 0"}` → `count: 25` |

Особенности и дефекты (исторические):

- Тесты **последовательно зависимы**: `gameId` — module-level переменная, заполняется
  первым тестом; запуск одного теста по отдельности упадёт.
- `TEST_URL` по умолчанию `localhost:3000` — **не** дефолтный порт сервера (8095).
- Тест «Uncover» мог попасть на уже закрытый ход/агента и дать ошибку (рандом) — тест
  потенциально нестабильный (flaky).

**Замена для socket.io-протокола:** smoke-тест протокола, которым миграция проверена
(22 проверки: create/join/resync, role-aware доска, hint/uncover, ошибки, новый раунд,
disconnect — websocket + polling, запуск на Node 12 в docker). Хранится вне репозитория;
при переписывании jest-тестов — восстановить по сценариям [16 §16.9](16-rooms-and-socketio.md).

**`server/test/serialization.test.ts` — юнит-тест** `serialization.extract`: проверка
примитивных мапперов (string/number) и сохранения экземпляра класса. Один тест.

### Как запускать (после починки)

Проблема: `server/jest.config.js` использует `preset: 'ts-jest'`, но `ts-jest` **удалён из
devDependencies** в незакоммиченных изменениях рабочего дерева (jest обновлён 25→29).
Сейчас `npx jest` упадёт с ошибкой резолва пресета.

Починка (не меняя кода приложения — только зависимостями):

```bash
cd server
npm install --save-dev ts-jest@^29      # версия, совместимая с jest 29
npx jest                                 # запустит оба теста
npx jest test/game.test.ts               # только интеграционный
```

Для интеграционного теста нужен живой сервер:

```bash
CODENAMES_HTTP_PORT=3000 node ../dist/server/main.js   # терминал 1
TEST_URL=http://localhost:3000 npx jest test/game.test.ts  # терминал 2
```

Замечание: `ts-jest` не упомянут в package.json, а `@types/jest` остался версии 25 —
несоответствие с jest 29 может дать предупреждения типов (не блокирует запуск).

## 13.3. Клиентские тесты

- `frontend/src/test.ts` — стандартный karma-bootstrap (`require.context('./', true, /\.spec\.ts$/)`)
  но spec-файлов нет, а `angular.json` не содержит architect-цели `test` (есть только
  `build`, `serve`, `extract-i18n`, `lint`). `npm test` / `npm run e2e` из
  `frontend/package.json` — нерабочие остатки шаблона Angular 9.
- Цели `lint` в `angular.json` ссылается на `tsconfig.spec.json`, которого нет →
  `ng lint` тоже, вероятно, сломан (требует проверки запуском).

## 13.4. Критические компоненты без тестов (ранжировано по риску)

1. **`GameModel`** (правила игры: стороны, ходы, завершение, убийца) — ядро продукта,
   покрыто лишь косвенно одним интеграционным тестом доски; логика `commitHint`/`uncoverAgent`
   в краевых случаях (count=0, досрочное завершение хода, assassin) не тестируется юнит-тестами.
2. **`RoomsService`** (жизненный цикл комнаты, последовательные раунды, cleanup) — не покрыт.
3. **`RoomsGateway`** (socket.io: ack-контракты, push-события, resync) — не покрыт
   (проверялся smoke-тестом при миграции, в репозитории не хранится).
4. **Восстановление из `rooms.json`** (`saveAll`/`loadAll`, `extract` для `GameModel`) —
   не покрыт; повреждение данных при баге обнаружится только в проде.
5. **Цикл очистки комнат** — не покрыт.
6. **Обработка ошибок** (assert-контур, коды, ack-форматы) — не покрыта.
7. **Frontend** (`RoomService` — самая сложная точка: resync, ack-ошибки, оптимистичные
   обновления) — не покрыт ничего.

## 13.5. Рекомендации по развитию тестирования

- Вынести чистую логику `GameModel` в юнит-тесты (он не зависит от express — можно
  тестировать без сервера; единственное внешнее — `generateId` и `shuffle-array`).
- Добавить интеграционные тесты комнат и ошибок: socket.io-клиент (`socket.io-client`
  уже в зависимостях фронта) против живого сервера; сценарии — [16 §16.9](16-rooms-and-socketio.md).
- Починить `ts-jest` и зафиксировать версию в package.json; добавить скрипт `"test"` в
  server/package.json.
- Frontend: минимально — юнит-тесты `RoomService` на моках socket-клиента
  (требует восстановления цели `test` в angular.json + karma-конфига).