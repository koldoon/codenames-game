# Модуль: `GameService` (frontend)

> ⚠ **Устарел (декабрь 2026).** Сервис удалён при переходе на socket.io
> ([16-rooms-and-socketio.md](../16-rooms-and-socketio.md)). Действенный аналог:
> `RoomService` (`frontend/src/app/services/room.service.ts`). Документ сохранён как
> историческая справка по rxjs-webSocket-клиенту.

Файл: `frontend/src/app/services/game.service.ts`. Центральный сервис клиента: единственная
точка контакта UI с HTTP API и WebSocket сервера; хранит актуальное состояние игры.

Статус: singleton (provided в `AppModule` как провайдер root-инъектора), живёт дольше
компонентов — состояние переживает навигацию между страницами.

## Состояние

```ts
gameId: string;                                        // текущая игра (обычное поле)
game = new BehaviorSubject<GameStatus | undefined>(undefined);  // полное состояние игры
playerType: PlayerType;                                // роль из URL
playersCount = new BehaviorSubject(0);                 // сколько игроков в комнате (WS)

private isConnected = false;
private connected$ = new Subject<Event>();             // openObserver WS
private disconnected$ = new Subject<Event>();          // closeObserver WS
private gameStream$ = webSocket<Message>({             // rxjs/webSocket
    url: getWebSocketUrl('/api/stream'),               // ws(s)://host/api/stream
    openObserver: this.connected$,
    closeObserver: this.disconnected$
});
```

## Реакции, настроенные в конструкторе

1. **`connected$`** → `isConnected = true`; при каждом открытии сокета:
   `getGameStatus()` (восстановление состояния из REST) + `joinGameStream()`
   (отправка `JoinGame` — повторная подписка на комнату после реконнекта).
2. **`disconnected$`** → `isConnected = false`; `debounceTime(2000)` +
   `distinct(value => this.isConnected)`; если через 2 секунды всё ещё не подключены —
   snackbar «Плохое соединение!» («Твою ж мать!», 5 секунд).
3. **`gameStream$`** → `retryWhen(errors => errors.pipe(delay(2000)))` — автоматическое
   переподключение через 2 секунды после ошибки; каждое сообщение → `onGameStreamMessage`.

## Публичные методы

| Метод | Поведение |
|---|---|
| `createNewGame(dictionaryIndex)` | `GET /api/games/create` c params `{from: gameId, dict}` (через `cleanHttpParams` — вырезает null/undefined). Возвращает промис `NewGameResponse`. Вызывается со страницы `game/new`; `from` даёт цепочку, если `gameId` уже установлен |
| `joinGame(gameId, playerType)` | запоминает id/роль; `getGameStatus()` + `joinGameStream()` |
| `sendHint(hint)` | `POST /api/games/:id/commit-code {message: hint}`; успех → dismiss snackbar; ошибка → `onSendHintError` (400 → подсказка про формат, иначе общий snackbar) и **rethrow**. Поскольку `GameFlowPanelComponent.onSendClick` делает `await sendHint(...)` и только потом очищает поле, при ошибке введённый текст шифровки сохраняется для правки |
| `uncoverAgent(index)` | если локально карточка уже не `UNKNOWN` — выход (оптимистичная защита); `GET .../agents/:i/uncover`; обновляет `board[index]` в `game` с `uncovered: false` (финальное значение — из WS-события); ошибка → `onUncoverAgentError` |

## Приватные методы

### `getGameStatus()`

`GET /api/games/:id/status?player=${playerType}`:

- успех → `game.next(value.game)`;
- если `value.game.id !== this.gameId` (сервер вернул другое звено цепочки) →
  `joinGame(value.game.id, playerType)` (рекурсивно переподключается на актуальную игру);
- если `value.game.isFinished` → snackbar «Игра завершена...»;
- ошибка 404 → `navigation.toError(404)` (страница «ссылка устарела»); прочее → общий snackbar.

### `onGameStreamMessage(msg)`

- `GameEvent` (kind 4): пуш `msg.event` в `game.log`; `game.move = msg.move`;
  - `AgentUncovered` → `board[event.index] = {...old, side: event.side, uncovered: playerType === Spymaster}`
    (для капитана карточка «тухнет», для игрока меняет цвет — см. [05 §5.3](../05-frontend.md));
  - `SpymasterHint` → no-op (ход уже обновлён через `msg.move`);
  - `GameFinished` → `game.isFinished = true` + snackbar;
  - обновить `blueLeft/redLeft` из сообщения; `game.next({...game})` (новая ссылка — для OnPush).
- `PlayerJoined` / `PlayerLeft` → `playersCount.next(msg.playersCount)`.
- `JoinGame` (kind 0 от сервера) → `navigation.toJoinGame(msg.gameId)` — редирект на новую
  игру цепочки (страница выбора роли).

### `onSendHintError` / `onUncoverAgentError` / `onUnknownGameError`

Маппинг HTTP-статусов в русскоязычные snackbar'ы:

- 400 при шифровке → «Вы что-то не то ввели, коллега! Проверьте: нужно ровно ОДНО СЛОВО
  и через ПРОБЕЛ ЦИФРА от 0 до 9» (6 секунд);
- 400 при раскрытии → «Не время раскрывать, ждем шифровку из Центра!»;
- 404 при статусе → страница ошибки;
- прочее → «Ошибка: Что-то пошло не так» / «Тваю ж мать!».

## Зависимости

`HttpClient`, `MatSnackBar`, `AppRoutingNavigationService` (конструктор), хелперы
`cleanHttpParams` и `getWebSocketUrl`, общие типы из `server/src/**` (`GameStatus`,
`Message`, `MessageKind`, `Side`, `GameEventKind`, `PlayerType`, ...).

## Особые случаи и дефекты

- `game` — `BehaviorSubject<undefined>`: компоненты должны фильтровать null/undefined
  (`PageBoardComponent` делает `filter(value => value != null)` и стартует с заглушки).
- Оптимистичное `uncovered: false` в `uncoverAgent` кратковременно рассинхронизровано
  с сервером (правда приходит WS-событием) — мигание у капитана.
- `gameId`/`playerType` — не reactive: компоненты, зависящие от них, должны обновляться
  через подписки на `game`/`playersCount` или параметр маршрута.
- При навигации между играми старое WS-соединение **не** закрывается — тот же сокет
  переподписывается новым `JoinGame` (сервер сам перемещает сокет между комнатами).
- Реконнект не восстанавливает пропущенные события между обрывом и `JoinGame` —
  поэтому сразу после reopen запрашивается полный REST-статус (это и покрывает «дыру»).