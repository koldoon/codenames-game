# 06. Справочник API

Все примеры ответов получены **живым запросом** к запущенному серверу (dev-режим, порт 8099;
в production из ответов удаляется поле `stack`). Базовый URL — корень сервера, тот же порт,
что и у фронтенда.

Общие соглашения:

- Формат — JSON везде. `POST /commit-code` принимает `Content-Type: application/json`
  (через `express.json()`; лимит тела — дефолтный 100kb body-parser'а).
- **Авторизации нет ни у одного endpoint'а.** Параметры `player`/роли — на усмотрение клиента.
- Ошибки — см. [04-backend.md §4.7](04-backend.md#47-обработка-ошибок-сквозной-контур).
  Типичные формы: `{message, name, code?, stack?}` (HttpError) или
  `{message: 'Unknown service error. See logs for details.'}` (500).
- Числовые enum'ы в URL/параметрах: `PlayerType` (`0` = Regular, `1` = Spymaster),
  `Side` (`0` UNKNOWN, `1` RED, `2` BLUE, `3` ASSASSIN, `4` NEUTRAL),
  `MessageKind` (`0` JoinGame, `1` PlayerJoined, `2` PlayerLeft, `3` Ping, `4` GameEvent),
  `GameEventKind` (`0` AgentUncovered, `1` SpymasterHint, `2` GameFinished).

## 6.1. HTTP API

### `GET /api/games/create`

Создать новую игру (опционально — в цепочке от существующей).

| Параметр | Где | Тип | По умолчанию | Смысл |
|---|---|---|---|---|
| `dict` | query | number | `0` | индекс словаря (`0` = первый YAML по алфавиту имён) |
| `from` | query | string | — | id предыдущей игры (для цепочки) |

Обработка (`GamesController.createGame` → `GamesService.createNewGame`):

1. `Number(dict) || 0` — мусорный `dict` → 0.
2. Словарь с таким индексом должен существовать, иначе **404** `DictionaryNotFound`.
3. Если задан `from` и такая игра есть, но у неё уже есть «активная» (последняя) игра
   цепочки (кто-то уже создал новую от неё) — возвращается id **уже созданной** игры
   (дедупликация, без создания новой).
4. Иначе: новый `GameModel` с 25 случайными словами выбранного словаря; при наличии
   `prevGameId` — линковка в цепочку (`rootGame`, `lastGame`, `gameInChain = prev+1`)
   и рассылка WS-сообщения `JoinGame` игрокам предыдущей игры.

Ответ **200**:

```json
{ "gameId": "B2Tj39Cr" }
```

Ошибки: 404 `DictionaryNotFound` (code 5). Побочные эффекты: создание игры в памяти,
возможная рассылка WS, рост `games` Map.

> Замечание: это GET, хотя операция создаёт состояние — отступление от REST-конвенций
> (намеренное: клиенту проще через `httpClient.get`).

### `GET /api/games/:gameId/status`

Получить состояние игры.

| Параметр | Где | Смысл |
|---|---|---|
| `gameId` | path | id игры |
| `player` | query | `0` — обычный игрок, `1` — капитан (Spymaster) |

Обработка: игра ищется в `Map`; берётся **активная** игра цепочки (`rootGame.lastGame`);
доска проецируется в зависимости от роли:

- Spymaster: `{name, side (реальная), uncovered}` для всех 25 карточек;
- Regular: `{name, side}` — реальная сторона только у раскрытых, у закрытых `side = 0`
  (UNKNOWN); поле `uncovered` не сериализуется вовсе.

Ответ **200** (сокращено):

```json
{
  "game": {
    "id": "B2Tj39Cr",
    "redLeft": 8, "blueLeft": 9,
    "move": {"side": 2, "hint": "", "count": 0, "isFinished": false, "isInited": false},
    "isFinished": false,
    "gameInChain": 1,
    "log": [],
    "board": [ {"name": "борт", "side": 0}, ... 25 элементов ]
  }
}
```

(Для капитана в `board` будут реальные `side` и `uncovered`; `log` — полный массив событий.)

Ошибки: **404** `GameNotFound` (code 3). Побочных эффектов нет (read-only).

### `GET /api/games/:gameId/agents/:agentId/uncover`

Раскрыть агента (карточку) с индексом `agentId` (0..24).

Обработка (`GamesService.uncoverAgent`):

1. Игра должна существовать → иначе **404** `GameNotFound` (code 3).
2. `game.board[agentIndex]` должен существовать → иначе **404** `AgentNotFound` (code 4).
3. `GameModel.uncoverAgent(index)`: возврат `null`, если карточка уже раскрыта, игра
   завершена, или ход не инициализирован/завершён → **400** `UncoverNotAllowed` (code 1).
4. Иначе: карточка помечается раскрытой, `move.count--`, пишется событие `AgentUncovered`,
   обновляются счётчики, возможно завершается ход/игра → новые события рассылаются в
   `gameEvents$` (WS `GameEvent` всем игрокам игры).
5. Если игра завершилась — `totalGamesPlayed++`.

Ответ **200**:

```json
{ "agent": {"index": 0, "name": "борт", "side": 1, "uncovered": true} }
```

Ошибки: 404 (нет игры/агента), 400 (нельзя раскрыть). Побочные эффекты: изменение состояния
игры, WS-рассылка, возможное завершение игры.

**Важно:** сервер не проверяет, кто именно раскрывает (капитан или игрок, его ли это ход) —
любой клиент с knowledge об `gameId` может дергать endpoint. Ограничение только на стороне
клиента (кнопка активна, если сторона UNKNOWN).

### `POST /api/games/:gameId/commit-code`

Отправить шифровку капитана.

Тело запроса (`CommitCodeRequest`):

```json
{ "message": "alpha 2" }
```

`message` — одна строка: `<слово> <число>`. Парсинг (`GamesService.commitCode`):
`message.trim().split(/[\s,;]+/)` → `[hint, count_s]`; `count = Number(count_s)`.

Валидация:

- `hint` непустой → иначе **400** `WrongSpymasterHint` (code 2; сообщение = имя enum'а,
  т.к. в `ErrorMessage` не задано);
- `count ∈ [0, (boardSize-1)/3 + 1]` = **[0, 9]** → иначе **400**
  `Invalid code word match count Expected: [0-9], got <value>` (без `code`);
- игра не завершена → иначе **400** `GameIsFinished` (code 0).

Обработка (`GameModel.commitHint`):

- сторона хода: если ход уже инициализирован — противоположная текущей, иначе — сторона
  первого хода (`move.side` из инициализации доски);
- внутреннее `count` хода = `matchCount == 0 ? 25 : matchCount + 1`
  (шифровка «0» означает «все 25 слов»);
- `move = {hint, side, count, isInited: true, isFinished: false}`;
- событие `SpymasterHint {side, hint, count: matchCount}` (в событие уходит **исходное**
  число, не внутреннее);
- событие рассылается WS-подписчикам как `GameEvent`.

Ответ **200**:

```json
{ "move": {"hint": "alpha", "side": 2, "count": 3, "isInited": true, "isFinished": false} }
```

Ошибки: 400 (формат/завершённая игра). Побочные эффекты: смена хода, WS-рассылка.

Примеры проверки (живьём): `"test 3"` → `count: 4`; `"xyz"` → 400 NaN; `"Joy 0"` → `count: 25`.

### `GET /api/dictionaries/index`

Список словарей для выбора при создании игры.

Ответ **200**:

```json
{
  "dictionaries": [
    {
      "name": "GaGa Games Standard",
      "description": "Стандартный набор привычных слов...\n",
      "warning": false,
      "words_example": ["побег", "наряд", "стрела", "ссылка", "пушкин"]
    },
    ...
  ]
}
```

`words_example` — 5 **случайных** слов (разные при каждом запросе). Ошибок нет.
Порядок словарей = сортировка имён YAML-файлов; индекс в массиве = `dict` для create.

### `GET /api/stat/info`

Статистика сервера (используется тестами и, судя по всему, ручной эксплуатацией).

Ответ **200**:

```json
{ "clientsConnected": 0, "totalGamesPlayed": 0, "upTime": "9.8s", "version": "441e350" }
```

- `clientsConnected` — число подключённых WS-сокетов (`GamesGateway.clientsCount`);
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

### Форматы ошибок (сводно)

| Ситуация | HTTP | Тело |
|---|---|---|
| Игра не найдена | 404 | `{"message":"Game not found","name":"NotFoundError","code":3,"stack":...?}` |
| Агент не найден | 404 | `{"message":"Agent not found","name":"NotFoundError","code":4,...}` |
| Словарь не найден | 404 | `{"message":"Dictionary not found","name":"NotFoundError","code":5,...}` |
| Раскрытие не разрешено | 400 | `{"message":"Agent is already uncovered or game or move is finished or not yet inited","name":"BadRequestError","code":1,...}` |
| Игра завершена (commit) | 400 | `{"message":"Game is finished","name":"BadRequestError","code":0,...}` |
| Пустая шифровка | 400 | `{"message":"WrongSpymasterHint","name":"BadRequestError","code":2,...}` |
| Число вне [0,9] / не число | 400 | `{"message":"Invalid code word match count Expected: [0-9], got NaN","name":"BadRequestError"}` |
| Прочая ошибка | 500 | `{"message":"Unknown service error. See logs for details."}` |

`stack` присутствует только при `NODE_ENV != 'production'`.

## 6.2. WebSocket API

### Подключение

- Endpoint: `ws(s)://<host>/api/stream` (тот же порт, что и HTTP; в проде — за nginx,
  поэтому сервер шлёт protocol-level ping каждые 10 секунд).
- Клиент подключается **один раз** на вкладку (`GameService` — singleton) и «подписывается»
  на комнату игры сообщением `JoinGame`.
- Аутентификации нет; проверка origin нет.

### Сообщения клиент → сервер

Единственное принимаемое сообщение (`MessageKind.JoinGame = 0`):

```json
{ "kind": 0, "gameId": "B2Tj39Cr" }
```

- Если `gameId` неизвестен серверу — ничего не произойдёт: игрок просто попадёт в «пустую»
  комнату с таким ключом (ошибки нет). Статус игры при этом клиент запросит отдельно по HTTP
  и получит 404 → страница ошибки.
- Повторный `JoinGame` с другим id перемещает сокет между комнатами
  (`movePlayerToGame`), старым игрокам отправляется `PlayerLeft`.
- Любое другое сообщение (в т.ч. не-JSON) — игнорируется; **не-JSON уронит обработчик**
  (нет try/catch — см. [14-technical-debt.md](14-technical-debt.md)).

### Сообщения сервер → клиент

Все сообщения — JSON с полем `kind`.

**`PlayerJoined` / `PlayerLeft` (`kind` = 1 / 2)** — при входе/выходе игрока из комнаты:

```json
{ "kind": 1, "gameId": "B2Tj39Cr", "playersCount": 2 }
```

Отправляется **всем** игрокам комнаты (кроме уходящего при `PlayerLeft` — он уходит,
тогда когда комната не опустела). `playersCount` — размер множества сокетов комнаты.
Используется клиентом для счётчика «N он-лайн».

**`GameEvent` (`kind` = 4)** — доменное событие игры:

```json
{
  "kind": 4,
  "gameId": "G3wWQ8IR",
  "blueLeft": 9, "redLeft": 8,
  "event": { "kind": 1, "hint": "alpha", "side": 2, "count": 2 },
  "move": { "hint": "alpha", "side": 2, "count": 3, "isInited": true, "isFinished": false }
}
```

Возможные `event`:

| `event.kind` | Форма | Когда |
|---|---|---|
| `0` AgentUncovered | `{"kind":0,"side":<Side>,"index":<i>}` | раскрытие агента (side — **открытая** сторона, т.е. публичная информация) |
| `1` SpymasterHint | `{"kind":1,"side":<PlayerSide>,"hint":"...","count":<исходное число>}` | капитан отправил шифровку |
| `2` GameFinished | `{"kind":2,"sideWinner":<PlayerSide>}` | игра завершена |

Поле `move` — актуальный ход после события; `blueLeft/redLeft` — актуальные счётчики.
Клиент обновляет доску/лог/счётчики из этого сообщения (отдельно имя агента не передаётся —
клиент берёт его из локального `board[index].name`).

**`JoinGame` (`kind` = 0)** — сервер перенаправляет игроков на новую игру цепочки:

```json
{ "kind": 0, "gameId": "kxBemjJJ" }
```

Отправляется игрокам **предыдущей** игры при создании linked-игры (`gamesChain$`).
Клиент выполняет `navigation.toJoinGame(gameId)` — переход на страницу выбора роли новой игры.

**`Ping` (`kind` = 3)** — определён в `api/ws/game_messages.ts`, но **никогда не отправляется**
(сервер использует protocol-level `ws.ping()`; клиент его не обрабатывает). Мёртвый контракт.

### Жизненный цикл соединения

- При открытии сокета сервер печатает в лог IP клиента (`x-forwarded-for` или
  `remoteAddress`) и общий счётчик клиентов.
- При закрытии — декремент счётчика, отцепление от комнаты, `PlayerLeft` остальным.
- Каждые 10 секунд сервер делает `ws.ping(1)` каждому подключённому сокету; при ошибке
  ping игрок отцепляется от комнаты (защита от «зависших» соединений за nginx).
- Клиентский rxjs-стрим переподключается сам (`retryWhen` + `delay(2000)`); после каждого
  reopen клиент заново шлёт `JoinGame` и запрашивает REST-статус (состояние восстанавливается).

Исходники протокола: `server/src/api/ws/game_messages.ts`; обработка —
`server/src/app/service/games_gateway.ts`; клиент — `frontend/src/app/services/game.service.ts`.