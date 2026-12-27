# 16. Комнаты и socket.io: архитектура игр (итерации 1–2)

Статус: **утверждена владельцем 2026-12-26**; ветка разработки `rooms-socketio`.
Заменяет архитектуру «цепочки игр» (см. [04-backend.md](04-backend.md), раздел игр)
и самописный fail-safe поверх express-ws.

## 16.1 Проблемы текущей архитектуры (as-is)

1. **Цепочка игр как механизм ссылки.** `createNewGame(dict, prevGameId)` линкует
   новый `GameModel` к предыдущему (`rootGame`/`lastGame`, `gameInChain + 1`), чтобы
   «старая» ссылка вела в текущую игру. Цена: поля-ссылки в доменной модели,
   редирект-сообщение `JoinGame{nextGameId}` по ws, редирект-логика в
   `getGameStatus` («id не совпал → joinGame»), cleanup-цикл, обязанный держать
   **все звенья цепочки**, и скрытая история раундов.
2. **Самописный fail-safe.** rxjs `webSocket` + `retryWhen(delay 2000)` на клиенте,
   повторный HTTP-status + повторный `JoinGame` после реконнекта, серверный
   ping-цикл раз в 10 с («за nginx»), ручной учёт сокетов в `gamePlayers`/`playerGame`.
3. **Две ветки состояния.** Мутации через REST (`create/status/uncover/commit-code`),
   push через ws; ошибки живут в двух местах (`HttpErrorResponse` и ws-сообщения),
   клиент дублирует логику слияния (REST-ответ + ws-события).
4. **Игрока нет как сущности.** `playersCount` = число ws-сокетов; роль приходит из
   URL/query и серверу не верифицируется (tech debt, см. 16.8).

## 16.2 Решения (протокол утверждения, 2026-12-26)

| # | Вопрос | Решение |
|---|--------|---------|
| 1 | Старые ссылки `/game/<id>` | страница ошибки «ссылка устарела» (mapping не храним) |
| 2 | Форма URL | `/room/:roomId/join`, `/room/:roomId/player/:playerType/board`, `/room/new` |
| 3 | Идентичность итерации 1 | анонимно; роль выбирается на клиенте и уходит в URL; сервер хранит роль на socket-сессию |
| 4 | Новый раунд | manual-кнопка «Создать игру» в завершённой игре (с подтверждением, как сейчас) |
| 5 | БД итерации 2 | MongoDB (контейнер уже на shark; изначальный план, ветка `origin/mongodb-support`); шов `RoomStore` закладывается в итерации 1 |
| 6 | Состояние при деплое | теряется; старый `games.json` новой версией игнорируется и удаляется |
| 7 | Имена игроков | не делаем; в шапке — счётчик подключённых, как сейчас |
| 8 | Размер бандла | +~40–60 КБ gz (`socket.io-client`) приемлем |

## 16.3 Доменная модель (итерация 1, in-memory)

```ts
interface PlayerSession {          // игрок = socket-сессия, не человек
    socketId: string;
    playerType: PlayerType;        // Spymaster | Regular
    joinedAt: number;
}

interface Room {
    id: string;                    // стабильный slug — вся ссылка игры
    dictionaryId: number;
    createdAt: number;
    lastActivityAt: number;        // touch на join/leave/ход/событие
    players: Map<string, PlayerSession>;
    currentGame: GameModel | null; // активный раунд
    gamesHistory: RoomGameRecord[];// минимум: id, finishedAt, gamesInRoom
    gamesInRoom: number;           // счётчик раундов (замена gameInChain)
}

interface RoomGameRecord {
    id: string;
    finishedAt: number | null;
    gamesInRoom: number;
}
```

- **Одна ссылка = одна комната.** `getJoinLink(roomId)` = `/room/:roomId`; ссылка
  не меняется между раундами и не «ведёт в следующее звено» — все клиенты в одной
  io-комнате `room:<id>` получают `game:started` и сбрасывают доску на месте.
- **Последовательные раунды.** Раунд завершён → `currentGame.isFinished = true`;
  `room:new-game` (ack) создаёт новый `GameModel` в той же комнате,
  `gamesInRoom + 1`, push `game:started` всем. Навигация при смене раунда не нужна.
- **`GameModel`**: удаляются `rootGame`, `lastGame`, `gameInChain`; появляется
  `indexInRoom` (выставляется `RoomsService`). Board/move/events/isFinished — без изменений.
- **Жизненный цикл комнаты**: создаётся вместе с первым раундом (`room:create`);
  удаляется cleanup-циклом, если `lastActivityAt` старше 1 часа (как сейчас с играми);
  presence игроков — только in-memory (socket-сессии), в персистентность не попадает.
- **Персистентность рестарта**: `data/rooms.json` (сериализация комнат без players;
  `currentGame` — plain-объект через существующий `serialization.extract`), сохранение
  по SIGINT/SIGTERM, загрузка на init — как сейчас с `games.json`. Старый `games.json`
  при старте новой версии игнорируется и удаляется (решение 6).
- **Словари** выносятся из `GamesService` в отдельный `DictionariesService`
  (загрузка yaml из `data/`, список описаний) — комнаты их только используют.

## 16.4 Протокол socket.io (итерация 1)

Библиотека: `socket.io@^4` сервер + `socket.io-client@^4`. Namespace `/`,
transports `['websocket', 'polling']` (fallback сам чинит «плохое соединение»),
heartbeat встроенный (`pingInterval 25s / pingTimeout 20s` — самодельный ping-цикл
и nginx-трюки не нужны; nginx-конфиг не менялся и менять не должен: ws-upgrade
уже работает, polling — обычный HTTP).

События (C→S, ack-колбэк обязателен для мутаций):

| Событие | Payload | Ack |
|---|---|---|
| `room:create` | `{ dictIndex }` | `{ roomId }` |
| `room:join` | `{ roomId, playerType }` | `{ roomState, gameStatus }` — **полное состояние сразу**; это же — resync после reconnect: socket.io reconnect → клиент заново `room:join` |
| `room:new-game` | `{ dictIndex? }` | `{ gameStatus }` или `{ error }` |
| `game:uncover` | `{ index }` | `{ agent }` или `{ error }` |
| `game:hint` | `{ message }` | `{ move }` или `{ error }` |

Push (S→C):

| Событие | Payload | Когда |
|---|---|---|
| `room:state` | `{ playersCount, gamesInRoom, isFinished }` | join/leave/смена раунда |
| `game:started` | `{ gameStatus }` | новый раунд |
| `game:event` | `{ event, move, blueLeft, redLeft }` | как сейчас (uncover/hint/finish) |
| `error:game` | `{ code, message }` | ошибки вне ack-контекста (disconnect и т.п.) |

- **Board по ролям серверный**: в `room:join`/resync сервер кладёт в payload board с
  скрытыми сторонами для `Regular` и полными для `Spymaster` (логика из старого
  `getGameStatus`). Роль хранится в `PlayerSession` сервера; query-параметр
  `?player=` больше не участвует в видимости.
- **Ошибки валидации** (нет хода, не то слово в шифровке, игра завершена) — через
  ack `{ error: { code, message } }`; клиент показывает те же snackbars, что сейчас.
- **REST остаётся** только для `GET /api/dictionaries` (resolve страницы `/room/new`)
  и `GET /api/stat/info` (ops). REST-мутации `create/status/uncover/commit-code`
  и ws-эндпоинт `/api/stream` удаляются.

## 16.5 Фронтенд

- `socket.io-client` в `package.json`; новый `RoomService` вместо `GameService`:
  один socket на приложение; lifecycle: `connect` → если есть roomId в состоянии —
  `room:join` (resync); `disconnect` → debounce-snackbar «Плохое соединение!»
  (как сейчас); поведение ошибок — ack-ошибки → snackbars.
- Удаляются: rxjs `webSocket`, `retryWhen`-цикл, `getWebSocketUrl`, ветки
  `HttpErrorResponse` в игровых вызовах, редирект-логика «id не совпал».
- Роуты: `/room/new` (выбор словаря, resolve dictionaries — REST),
  `/room/:roomId/join` (роль + копирование ссылки),
  `/room/:roomId/player/:playerType/board`; старый `/game/:id/...` →
  `page-error` с кодом «ссылка устарела» (redirect `**` → start сохраняется).
- `page-new-game`: ack `room:create` → навигация на `/room/:id/join`.
- `page-join`: ссылка комнаты = текущий roomId; выбор роли как сейчас.
- `page-board`: действия через ack; `game:started` сбрасывает доску на месте
  (без навигации); кнопка «Создать игру» → `room:new-game` с подтверждением;
  тулбар: счётчик раундов из `room:state.gamesInRoom`; drawer/бейдж/PWA — без изменений.

## 16.6 Шов под итерацию 2 (БД)

```ts
interface RoomStore {
    get(roomId: string): Promise<Room | null>;
    save(room: Room): Promise<void>;
    delete(roomId: string): Promise<void>;
    listStale(olderThanMs: number): Promise<Room[]>;   // для cleanup
    saveAll?(): Promise<void>;                         // только for in-memory (SIGTERM)
}
```

Итерация 1: `InMemoryRoomStore` (Map + rooms.json). Итерация 2: `MongoRoomStore`
(коллекции `rooms`, `games`; players/presence остаются in-memory). Socket-гейтвей
и контроллеры не знают, где живут комнаты: работают только через `RoomsService`
и `RoomStore`.

## 16.7 Миграция и выкладка

1. WP1 домен (комнаты, store, cleanup, персистентность) — сервер компилируется,
   старый ws-контур ещё жив (откат).
2. WP2 серверный socket.io-контур; удаление express-ws/ws/REST-мутаций.
3. WP3 фронт (socket-сервис, роуты, компоненты).
4. WP4 локальная проверка (см. 16.9) + веса бандла + es5/es2015-чанки.
5. WP5 документы (05, 11, 14) и выкладка штатным циклом: backup-образ,
   wipe старого `games.json` (решение 6), проверки на проде и телефоне;
   откат = запуск backup-образа (старый формат игр обратно не читаем — осознанно).

## 16.8 Риски и tech debt

- **Доверенная роль**: до итерации 2 роль выбирает клиент (URL); сервер хранит её
  на сессию, но не аутентифицирует (LAN-игра между друзьями; аутентификация —
  вне скоупа). Фиксировано здесь как debt.
- **Multi-instance не поддерживается**: io-комнаты и `RoomStore` in-memory; для
  LAN-приёмлемо; при росте — итерация 2 (БД) + адаптер socket.io redis (вне скоупа).
- **Рантайм Node 26** (`node:26-alpine`, с 2026-12-27): socket.io v4 официально
  требует node ≥ 10 — совместимо; проверено 22/22 smoke-проверок протокола и
  сборка клиентской части с `socket.io-client` на Node 26 (см. [11-infrastructure](11-infrastructure-and-deployment.md)).
- **Бандл**: +~40–60 КБ gz (решение 8).
- **Тесты сервера** починены отдельной веткой `tests` (декабрь 2026): jest 29 + ts-jest,
  юнит-тесты `GameModel`/`RoomsService`, golden-тест wire-протокола (см.
  [13-testing.md](13-testing.md)). Устаревший REST-тест `game.test.ts` удалён.

## 16.9 Сценарии проверки (локально, два браузера)

Сценарии 1–5 автоматизированы на уровне протокола в `server/test` (golden-тест против
живого сервера, детерминированный сид случайности) — см. [13-testing.md](13-testing.md).
Сценарий 6 (старые ссылки) — фронтенд-роутинг, серверными тестами не покрыт;
сценарий 7 (персистентность) — ручная проверка.

1. `/start` → «Создать игру» → выбор словаря → `/room/:id/join` → «как капитан» → доска;
   вторая вкладка по ссылке → «как напарник».
2. Капитан: шифровка → у обоих появляется в журнале; ход переходит opposing-стороне.
3. Рядовой: uncover → карточки раскрываются у обоих (у капитана стороны видны сразу).
4. Завершение раунда → snackbars у обоих; «Создать игру» у капитана → доска
   сбрасывается у обоих **без смены URL**.
5. Reconnect: закрыть вкладку рядового, открыть снова по ссылке → состояние
   восстановлено (resync через `room:join`-ack); счётчик игроков корректен.
6. Старающая ссылка `/game/<старыйId>` → страница «ссылка устарела».
7. Рестарт сервера → комнаты восстановлены из `rooms.json`.