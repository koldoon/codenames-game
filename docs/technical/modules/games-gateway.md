# Модуль: `GamesGateway`

> ⚠ **Устарел (декабрь 2026).** Модуль удалён при переходе на socket.io
> ([16-rooms-and-socketio.md](../16-rooms-and-socketio.md)). Действенный аналог:
> `RoomsGateway` (socket.io, ack-контракты, push-события). Документ сохранён как
> историческая справка по express-ws-гейтвею.

Файл: `server/src/app/service/games_gateway.ts`. WebSocket-шлюз: endpoint `/api/stream`,
учёт подключённых игроков, адресная рассылка событий. Реализует `OnApplicationInit`.

## Назначение и ответственность

- Принять WS-соединения на `/api/stream` (через `express-ws`).
- Вести реестр «игра ↔ сокеты»:
  - `gamePlayers: Map<GameId, Set<WebSocket>>` — игроки конкретной игры;
  - `playerGame: Map<WebSocket, GameId>` — обратный указатель (в какой игре сокет);
  - `clientsCount` — общее число сокетов (для `/api/stat/info` и логов).
- Подписаться на `gameEvents$` и `gamesChain$` из `GamesService` и рассылать сообщения
  только адресатам.
- Держать соединения живыми за reverse-proxy (ping каждые 10 секунд).

## Публичный интерфейс

Конструктор: `new GamesGateway(wsApp: expressWs.Application, gamesService: GamesService)`
(принимает именно `expressWs.Application` — у него есть метод `.ws()`; создаётся в
`Application.bootstrap()` как `express_ws(app).app`). Методов наружу нет — всё через
подписки и события сокета.

## Алгоритмы

### `init()`

```
this.app.ws('/api/stream', this.onClientConnected)
this.beginClientsPingPongCycle(10_000)
this.bindToGamesEvents()
```

### `bindToGamesEvents()`

- Подписка на `gamesService.gameEvents$`: для каждого `{game, event}` —
  `sendMessageToPlayers(game.id, {kind: GameEvent, gameId, blueLeft, redLeft, event, move})`.
- Подписка на `gamesService.gamesChain$`: для `{prevGameId, nextGameId}` —
  `sendMessageToPlayers(prevGameId, {kind: JoinGame, gameId: nextGameId})`
  (игроки старой игры получают редирект на новую).

### `onClientConnected(ws, req)`

1. `clientsCount++`; лог: IP из `x-forwarded-for` (первый в списке) или `req.connection.remoteAddress`,
   плюс общий счётчик.
2. `ws.on('close')` → `onClientDisconnected(ws)`.
3. `ws.on('message')` → `JSON.parse(data.toString())` **без try/catch**; если `msg.kind == JoinGame`
   → `onJoinGame(ws, msg.gameId)`. Прочие сообщения игнорируются.

### `onJoinGame(ws, gameId)`

`movePlayerToGame(ws, gameId)` + рассылка `PlayerJoined {playersCount}` всем игрокам комнаты
(включая вошедшего).

### `movePlayerToGame(ws, toGameId)`

- Если сокет уже в целевой игре (`playerGame.get(ws) == toGameId`) — выход.
- Удалить из `playerGame`; если была в старой игре — удалить из её `Set`; если `Set` опустел —
  удалить запись игры из `gamePlayers` (и **не** слать `PlayerLeft`); иначе разослать
  `PlayerLeft {playersCount}` оставшимся.
- Если `toGameId` задан — записать в `playerGame` и добавить сокет в `Set` целевой игры
  (создаётся при необходимости — `getGamePlayers`).

### `onClientDisconnected(ws)`

`clientsCount--`; `movePlayerToGame(ws, null)` (отцепить от всех игр); лог
«Client disconnected | total N» — внимание: логируется `this.playerGame.size` (число сокетов,
привязанных к играм), а не `clientsCount` (общее число сокетов) — при отключении сокета,
не состоявшего в игре, числа разойдутся. Мелкий дефект логов.

### `beginClientsPingPongCycle(intervalMs)` (приватный)

Рекурсивно: `await asyncDelay(intervalMs)` → для каждого сокета из `playerGame` —
`ws.ping(1)` (protocol-level ping; при ошибке — `movePlayerToGame(ws, null)`). Назначение
(комментарий в коде): nginx по умолчанию рвёт неактивные WS-соединения через 30 секунд.

## Сообщения (протокол)

Определены в `server/src/api/ws/game_messages.ts`:

| kind | Сообщение | Направление | Поля |
|---|---|---|---|
| 0 | `JoinGame` | клиент→сервер (подписка) и сервер→клиент (редирект цепочки) | `gameId` |
| 1 | `PlayerJoined` | сервер→клиент | `gameId`, `playersCount` |
| 2 | `PlayerLeft` | сервер→клиент | `gameId`, `playersCount` |
| 3 | `Ping` | **не используется** (мёртвый контракт; сервер шлёт protocol-level ping) | — |
| 4 | `GameEvent` | сервер→клиент | `gameId`, `event`, `move`, `redLeft`, `blueLeft` |

## Ошибки и особые случаи

- Некорректный JSON от клиента → исключение в обработчике `message` (нет try/catch);
  сокет не закрывается явно; процесс продолжается за счёт глобального обработчика
  `uncaughtException` (см. [14-technical-debt.md C1](../14-technical-debt.md)).
- `sendMessageToPlayers` оборачивает `ws.send` в try/catch с **пустым** catch — ошибки
  отправки игнорируются (сокет может быть в состоянии closing).
- Join в несуществующую игру не ошибкируется: создаётся пустая комната; клиент при этом
  получит 404 при запросе REST-статуса и уйдёт на страницу ошибки.
- Ping-цикл и подписки создают «вечные» таймеры без `unref()` — процесс не завершится сам,
  если импортировать модуль вне сервера.

## Связанные компоненты

`GamesService` (subjects, состояние игр), `express-ws`/`ws` (транспорт), `StatController`
(`clientsCount`), `asyncDelay`/`bindClass`/`Logecom` (core). Клиентская половина —
`GameService.gameStream$` и `onGameStreamMessage` (`frontend/src/app/services/game.service.ts`).