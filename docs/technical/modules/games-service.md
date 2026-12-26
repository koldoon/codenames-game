# Модуль: `GamesService`

> ⚠ **Устарел (декабрь 2026).** Модуль удалён при переходе на архитектуру «комнаты +
> socket.io» ([16-rooms-and-socketio.md](../16-rooms-and-socketio.md)). Действующие аналоги:
> `RoomsService` + `DictionariesService` + `InMemoryRoomStore`. Документ сохранён как
> историческая справка по архитектуре «цепочек игр».

Файл: `server/src/app/service/games_service.ts`. Ядро сервера: управление жизненным циклом
игр, загрузка словарей, очистка, снимок состояния. Реализует `OnApplicationInit`.

## Назначение и ответственность

- Хранит все игры в памяти: `private games = new Map<GameId, GameModel>()`.
- Загружает словари из `dist/data/*.yaml` при старте.
- Публикует доменные события в два rxjs `Subject`:
  - `gameEvents$: Subject<{game, event}>` — каждое событие игры (для WS-рассылки);
  - `gamesChain$: Subject<{prevGameId, nextGameId}>` — создание новой игры в цепочке.
- Счётчик `totalGamesPlayed` (завершённые игры с момента старта, не сохраняется).
- Фоновая очистка старых игр; снимок/восстановление `games.json`.

## Публичный интерфейс

| Метод | Вход | Выход | Ошибки |
|---|---|---|---|
| `init()` | — | Promise | — |
| `getDictionaries()` | — | `DictionaryDescription[]` (+`words_example`) | — |
| `createNewGame(dictionaryId?, prevGameId?)` | индекс словаря, id предыдущей игры | `Promise<GameId>` | 404 `DictionaryNotFound` |
| `getGameStatus(gameId, playerType)` | id, роль | `Promise<GameStatus>` | 404 `GameNotFound` |
| `uncoverAgent(gameId, agentIndex)` | id, индекс | `Promise<Agent>` | 404 `GameNotFound`/`AgentNotFound`; 400 `UncoverNotAllowed` |
| `commitCode(gameId, message)` | id, строка `"слово число"` | `Promise<GameMove>` | 400 `WrongSpymasterHint` / range / `GameIsFinished` |

## Алгоритмы

### `init()`

```
process.on('SIGINT' | 'SIGTERM', this.storeGames)   // bindClass гарантирует this
loadDictionaries()
loadGames()
beginOldGamesRemovingCycle(60 * 60 * 1000)
```

### `loadDictionaries()`

`fs.readdirSync(dataDir)` → фильтр по расширению `yaml` → `.sort()` (по имени файла) →
для каждого `new LocalDictionaryImpl(path)` → push в `this.dictionaries`. Индекс в массиве =
id словаря для API. Фактический порядок: `1-gaga.yaml`→0, `2-denull.yaml`→1, `3-adult.yaml`→2.
Если файлов нет — `logger.error`, но не падение (дальше создание игры вернёт 404).

### `createNewGame(dictionaryId = 0, prevGameId?)`

1. `dictionary = this.dictionaries[dictionaryId]`; `assert.found(dictionary, createGameError(DictionaryNotFound))` → 404.
2. Дедупликация цепочки: если `prevGameId` задан и игра существует, но `prevGame != prevGame.getActiveGame()`
   (кто-то уже создал следующую игру) — вернуть `prevGame.getActiveGame().id`.
3. `newGame = new GameModel()`; `newGame.init(dictionary.getRandomWords(newGame.boardSize))`
   (25 слов; при нехватке — `Error` из `init` → 500).
4. `this.games.set(newGame.id, newGame)`.
5. Если `prevGameId` и предыдущая игра есть:
   - `newGame.rootGame = prevGame.getMainGame()`;
   - `newGame.rootGame.lastGame = newGame`;
   - `newGame.gameInChain = prevGame.gameInChain + 1`;
   - `gamesChain$.next({prevGameId, nextGameId: newGame.id})` → Gateway шлёт WS `JoinGame`
     игрокам предыдущей игры.
6. Вернуть `newGame.id`.

Всё синхронно внутри async-метода без await → атомарно в однопоточном Node (гонки двух
параллельных «создать игру от X» нет).

### `getGameStatus(gameId, playerType)`

- `assert.found(game, GameNotFound)`; затем `game = game.getActiveGame()` (актуальное звено цепочки).
- Проекция доски по роли:
  - Spymaster: `{name, side (реальный), uncovered}`;
  - Regular: `{name, side: uncovered ? side : UNKNOWN}` — поле `uncovered` не создаётся
    (в JSON его не будет).
- Возвращает `{id, redLeft, blueLeft, move, isFinished, gameInChain, log: game.events, board}`.
  `log` — полный массив событий (растёт без ограничения).

### `uncoverAgent(gameId, agentIndex)`

1. `assert.found(game, GameNotFound)`; `assert.found(game.board[agentIndex], AgentNotFound)`.
2. Запомнить `eventsBefore = game.events.length`.
3. `agent = game.uncoverAgent(agentIndex)`; `assert.value(agent, UncoverNotAllowed)` → 400,
   если нельзя (уже раскрыт / игра завершена / ход не активен).
4. Для каждого нового события (`i` от `eventsBefore` до конца) — `gameEvents$.next({game, event})`
   (обычно одно; при завершении игры — два: AgentUncovered + GameFinished).
5. Если `game.isFinished` → `totalGamesPlayed += 1`.
6. Вернуть `agent`.

### `commitCode(gameId, message)`

1. `assert.found(game, GameNotFound)`.
2. `const [hint, count_s] = message.trim().split(/[\s,;]+/)`; `count = Number(count_s)`.
3. `assert.value(hint != '', WrongSpymasterHint)`; `assert.range(count, [0, (boardSize-1)/3 + 1])`
   = `[0, 9]`.
4. `move = game.commitHint(hint, count)`; `assert.value(move, GameIsFinished)` → 400, если игра
   завершена (`commitHint` возвращает `false`).
5. `gameEvents$.next({game, event: game.events[game.events.length - 1]})` (событие шифровки).
6. Вернуть `move`.

### `beginOldGamesRemovingCycle(intervalMs)` (приватный)

Рекурсивный цикл: пройти по `this.games`; если `now - game.getActiveGame().lastModified > intervalMs`
→ `this.games.delete(gameId)`. Ключевой момент: сравнивается дата **активной** игры цепочки
(у всех звенов она одна), поэтому цепочка удаляется целиком или не удаляется вовсе. Затем
лог `Cleanup [games_removed: N, duration, mem_usage]` — **дефект: `gamesRemoved` объявлен как
`const = 0` и никогда не растёт**. После — `await asyncDelay(intervalMs)` и рекурсия.

### `storeGames()` (SIGINT/SIGTERM)

`JSON.stringify([...games.values()], replacer)`, где replacer заменяет `rootGame`/`lastGame`
на их `id`; `fs.writeFileSync(lastGamesFile, json)`; `process.exit()`. Ошибка записи —
логируется, но `process.exit()` всё равно выполняется. Запись не атомарная.

### `loadGames()`

Если файла нет — выход. Иначе: `JSON.parse` → для каждой записи `extract(new GameModel(), obj)`
(«сырой» путь сериализации: GameModel без декораторов; `lastModified` → Date, массивы как есть)
→ `games.set(id, model)`. Второй проход: для каждой записи восстановить `rootGame`/`lastGame`
по id из реестра (в JSON это строки, после `extract` остаются самоссылками конструктора).
Ошибки — `logger.warn`, сервер стартует без игр.

## Зависимости и побочные эффекты

- Зависимости: `fs`, `path`, `js-yaml` (через LocalDictionaryImpl), `rxjs`, `bytes`,
  `pretty-ms`, core-утилиты. Снаружи — ничего.
- Побочные эффекты: запись `dist/data/games.json` при остановке; изменение процесса
  (обработчики сигналов); рекурсивный таймер (без `unref`).
- Связанные компоненты: `GamesGateway` (подписчик на subjects), контроллеры (вызывают методы),
  `GameModel`, `LocalDictionaryImpl`, `serialization`.