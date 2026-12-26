# 06. Справочник API

> **Игровой API — socket.io** (архитектура «комнаты», декабрь 2026). REST остался только
> для вспомогательных ручек (словари, статистика). Протокол и мотивация —
> [16-rooms-and-socketio.md §16.4](16-rooms-and-socketio.md).
> Примеры ответов получены **живыми запросами** (smoke-тест протокола и dev-режим;
> в production из HTTP-ответов удаляется поле `stack`).

Базовый URL — корень сервера, тот же порт, что и у фронтенда.

Общие соглашения:

- Формат — JSON везде (socket.io сериализует payload'ы как JSON по умолчанию).
- **Авторизации нет ни у одного запроса.** Роль (`playerType`) — на усмотрение клиента
  (доверенная роль — tech debt, [14-technical-debt.md](14-technical-debt.md)).
- Ошибки: HTTP-ручки — см. [04-backend.md §4.7](04-backend.md#47-обработка-ошибок-сквозной-контур);
  игровые запросы — ack-конверт `{ok: false, error: {code, message}}` (§6.2).
- Числовые enum'ы в payload'ах: `PlayerType` (`0` = Regular, `1` = Spymaster),
  `Side` (`0` UNKNOWN, `1` RED, `2` BLUE, `3` ASSASSIN, `4` NEUTRAL),
  `GameEventKind` (`0` AgentUncovered, `1` SpymasterHint, `2` GameFinished).

## 6.1. HTTP API (вспомогательный)

Игровые мутации (`create/status/uncover/commit-code`) **удалены** вместе с express-ws —
всё через socket.io (§6.2). Старый endpoint `/api/games/*` отвечает 404.

### `GET /api/dictionaries/index`

Список словарей для выбора при создании комнаты.

Ответ **200**:

```json
{
  "dictionaries": [
    {
      "name": "GaGa Games Standard",
      "description": "Стандартный набор привычных слов...\n",
      "warning": false,
      "words_example": ["побег", "наряд", "стрела", "ссылка", "пушкин"]
    }
  ]
}
```

`words_example` — 5 **случайных** слов (разные при каждом запросе). Ошибок нет.
Порядок словарей = сортировка имён YAML-файлов; индекс в массиве = `dictIndex` для `room:create`.

### `GET /api/stat/info`

Статистика сервера (используется проверками деплоя).

Ответ **200**:

```json
{ "clientsConnected": 0, "totalGamesPlayed": 0, "upTime": "9.8s", "version": "94f2dec" }
```

- `clientsConnected` — число подключённых socket.io-сокетов (`RoomsGateway.clientsCount`);
- `totalGamesPlayed` — счётчик завершённых игр с момента старта (не сохраняется между перезапусками);
- `upTime` — человекочитаемый (pretty-ms);
- `version` — git-коммит сборки из `dist/server/version`.

### Служебные маршруты

| Маршрут | Поведение |
|---|---|
| `GET /api/*` (неизвестный) | **404** `{message: "__no_log_error__", name: "NotFoundError"}` — не логируется |
| `GET /*.php*` | то же (защита от сканеров) |
| `GET /*` (не API, не статика) | `dist/frontend/index.html` (SPA-fallback) |
| статические файлы | `express.static(dist/frontend)` |
| `/socket.io/*` | обрабатывает socket.io (websocket + polling) |

## 6.2. Socket.IO API

### Подключение

- Endpoint: `/socket.io/` (дефолтный путь socket.io), тот же origin, что и у фронтенда.
- Транспорты: `websocket` + `polling` (fallback). За nginx (прод): `location /` проксирует
  всё с `Upgrade`/`Connection`-заголовками — websocket работает; polling — обычная
  long-polling-пара запросов.
- Heartbeat встроен: `pingInterval: 25s`, `pingTimeout: 20s` (самодельный ping-цикл
  старого гейтвея больше не нужен).
- Клиент подключается **один раз на вкладку** (`RoomService` — singleton Angular) и
  «подписывается» на комнату событием `room:join`.
- Аутентификации нет; проверка origin нет.

### Ack-конверт

Каждый игровой запрос отвечает **одним** колбэком-аргументом (socket.io ack):

```ts
type Ack<T> =
  | { ok: true,  data: T }
  | { ok: false, error: { code: number, message: string } };
```

`code` — член `ErrorCode` (`server/src/api/api_error.ts`) либо HTTP-подобный статус для
инфраструктурных ошибок. Имена событий и формы payload'ов — единый источник истины
`server/src/api/io/room_messages.ts` (импортируется и сервером, и фронтом).

### Запросы клиент → сервер

| Событие | Payload | Ack `data` | Ошибки |
|---|---|---|---|
| `room:create` | `{dictIndex?: number}` | `{roomId}` | `DictionaryNotFound` (5) |
| `room:join` | `{roomId, playerType}` | `{roomState, gameStatus}` | `RoomNotFound` (3), `NoActiveGame` (6) |
| `room:new-game` | `{roomId, dictIndex?}` | `{gameStatus}` | `RoomNotFound` (3), `GameNotFinished` (7), `NoActiveGame` (6) |
| `game:uncover` | `{roomId, index}` | `{agent}` | `RoomNotFound` (3), `AgentNotFound` (4), `UncoverNotAllowed` (1), `NoActiveGame` (6) |
| `game:hint` | `{roomId, message}` | `{move}` | `RoomNotFound` (3), `WrongSpymasterHint` (2), `GameIsFinished` (0), `NoActiveGame` (6), без `code` — 400-формат (`Invalid code word match count…`) |

Подробности обработки:

- **`room:create`** — создаёт комнату и первый раунд (`gamesInRoom = 1`); возвращает
  стабильный `roomId` — вся дальнейшая ссылка игры.
- **`room:join`** — регистрирует сессию `{socketId, playerType, joinedAt}`; **ack содержит
  полное состояние** (`roomState` + role-aware `gameStatus`) — это же является resync'ом
  после реконнекта: клиент заново шлёт `room:join`, сервер отвечает снапшотом.
  Повторный join с другим `roomId` перемещает сокет между io-комнатами (старой комнате
  уходит `room:state` с уменьшенным счётчиком).
  Доска role-aware: капитану — реальные стороны всех агентов; рядовому — сторона только
  у раскрытых, у закрытых `side = 0` (UNKNOWN), поле `uncovered` не сериализуется.
- **`room:new-game`** — новый раунд в той же комнате; возможен только если текущий
  раунд завершён (иначе `GameNotFinished` (7)). Новый раунд **не меняет ссылку**:
  всем членам комнаты уходит push `game:started`, клиенты сбрасывают доску на месте.
- **`game:uncover`** — `GameModel.uncoverAgent(index)`; возможный возврат `null`
  (карточка раскрыта / ход не инициализирован или завершён / игра окончена) →
  `UncoverNotAllowed` (1). При завершении игры — `totalGamesPlayed++` и запись в
  историю комнаты. Сервер **не проверяет**, кто именно раскрывает (tech debt).
- **`game:hint`** — парсинг `"<слово> <число>"` (`split(/[\s,;]+/)`); `count ∈ [0, 9]`;
  внутреннее `count` хода = `matchCount == 0 ? 25 : matchCount + 1` (шифровка «0» —
  «все 25 слов»); событие `SpymasterHint` несёт **исходное** число.

Примеры ack (живьём, smoke-тест):

```json
{ "ok": true, "data": { "roomId": "aoE8LfGw" } }
{ "ok": false, "error": { "code": 3, "message": "Room not found" } }
{ "ok": false, "error": { "code": 7, "message": "Current game is not finished yet" } }
```

### Push'и сервер → клиент

| Событие | Payload | Когда |
|---|---|---|
| `room:state` | `{playersCount, gamesInRoom, isFinished}` | join/leave/смена состава; счётчик «N он-лайн» |
| `game:started` | `{gameStatus}` | новый раунд; **каждому сокету индивидуально** (доска role-aware) |
| `game:event` | `{event, move, blueLeft, redLeft}` | uncover/hint/finish — всем членам io-комнаты `room:<id>` |

Форма `event` (та же, что в старом протоколе):

| `event.kind` | Форма | Когда |
|---|---|---|
| `0` AgentUncovered | `{"kind":0,"side":<Side>,"index":<i>}` | раскрытие агента (side — **открытая** сторона, публичная информация) |
| `1` SpymasterHint | `{"kind":1,"side":<PlayerSide>,"hint":"...","count":<исходное число>}` | капитан отправил шифровку |
| `2` GameFinished | `{"kind":2,"sideWinner":<PlayerSide>}` | игра завершена |

Поле `move` — актуальный ход после события; `blueLeft/redLeft` — актуальные счётчики.
Клиент обновляет доску/лог/счётчики из этого сообщения (имя агента не передаётся —
клиент берёт его из локального `board[index].name`).

`GameStatus` (в ack `room:join`/`room:new-game` и в push `game:started`):

```json
{
  "id": "B2Tj39Cr",
  "redLeft": 8, "blueLeft": 9,
  "move": {"side": 2, "hint": "", "count": 0, "isFinished": false, "isInited": false},
  "isFinished": false,
  "gameInRoom": 1,
  "log": [],
  "board": [ {"name": "борт", "side": 0}, "... 25 элементов" ]
}
```

### Жизненный цикл соединения

- При открытии сокета сервер печатает в лог `socket.id` и общий счётчик клиентов.
- При закрытии (в т.ч. при закрытии вкладки) — декремент счётчика, `leaveRoom`
  (сессия убирается, остальным уходит `room:state`).
- Разрыв соединения: socket.io переподключается сам (клиент: `reconnectionDelay: 2000`);
  после reconnect фронт заново шлёт `room:join` — серверный ack = полный resync
  (никаких самодельных retry-циклов и повторных HTTP-запросов, как в старой архитектуре).
- Сессия игрока привязана к `socket.id`: при reconnect это **новая** сессия (старая
  снимается disconnect'ом предыдущего соединения). Игрок — анонимная socket-сессия,
  не человек (итерация 1).

Исходники протокола: `server/src/api/io/`; сервер — `server/src/app/service/rooms_gateway.ts`;
клиент — `frontend/src/app/services/room.service.ts`.