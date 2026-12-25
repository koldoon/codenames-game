# 07. Модель данных

**Базы данных в проекте нет.** Все данные живут в оперативной памяти процесса; сохранение
между перезапусками сводится к одному файлу-снимку (`games.json`), YAML-словари — только
для чтения. Это
осознанное решение (README: «No any database is used, all the games are kept in runtime
memory»). В ветке `mongodb-support` был зачаток MongoDB-слоя (`room_model.ts`,
`storage/room.ts`, `mongodb_transport.ts`), но в `master` он не попал.

## 7.1. ER-диаграмма сущностей в памяти

```mermaid
erDiagram
    GAME ||--o{ AGENT : "board (25)"
    GAME ||--|| GAME_MOVE : "move (текущий)"
    GAME ||--o{ GAME_EVENT : "events (лог)"
    GAME ||--o| GAME : "rootGame / lastGame (цепочка)"
    DICTIONARY ||--o{ GAME : "источник слов"

    GAME {
        string id PK "generateId(8), 58-символьный алфавит"
        int boardSize "= 25 (константа)"
        date lastModified "обновляется при каждом uncoverAgent"
        int redLeft "осталось красных, старт 8 (+1 стартовой стороне)"
        int blueLeft "осталось синих, старт 8 (+1 стартовой стороне)"
        bool isFinished "завершена ли игра"
        int gameInChain "1 для корневой игры, далее +1"
    }
    AGENT {
        int index "0..24, позиция на доске"
        string name "слово из словаря"
        int side "Side: 0 UNKNOWN / 1 RED / 2 BLUE / 3 ASSASSIN / 4 NEUTRAL"
        bool uncovered "раскрыт ли"
    }
    GAME_MOVE {
        string hint "слово-шифровка"
        int count "внутреннее: matchCount+1 (или 25 при '0')"
        int side "PlayerSide: 1 RED / 2 BLUE — чей ход"
        bool isFinished "ход исчерпан/завершён"
        bool isInited "была ли хотя бы одна шифровка"
    }
    GAME_EVENT {
        int kind "0 AgentUncovered / 1 SpymasterHint / 2 GameFinished"
        int index "для AgentUncovered"
        int side "сторона агента / сторона шифровки / победитель"
        string hint "для SpymasterHint"
        int count "исходное число шифровки"
    }
    DICTIONARY {
        string name "из YAML"
        string description "из YAML"
        bool warning "из YAML (warn)"
        string_array dictionary "уникальные слова"
    }
```

Исходник: [`diagrams/data-model-er.mmd`](diagrams/data-model-er.mmd).

## 7.2. `GameModel` — основная сущность

Файл: `server/src/model/game_model.ts`. Как класс напрямую не сохраняется — при восстановлении
из `games.json` создаётся через `serialization.extract(new GameModel(), plainObject)`.

| Поле | Тип | Инициализация | Назначение |
|---|---|---|---|
| `id` | `readonly string` | `generateId(8)` | публичный идентификатор (в URL) |
| `boardSize` | `readonly number` | `25` | размер доски (жёстко) |
| `board` | `Agent[]` | `[]` → заполняется в `init()` | 25 карточек |
| `move` | `GameMove` | `{hint:'', count:0, isFinished:false, isInited:false, side:RED}` | текущий ход; после `init()` сторона = «первая сторона» |
| `events` | `GameEvent[]` | `[]` | полный лог событий (растёт без ограничения) |
| `redLeft` / `blueLeft` | `number` | `8` / `8` | сколько агентов команды не раскрыто; в `init()` +1 стартовой стороне |
| `isFinished` | `boolean` | `false` | завершена ли игра |
| `lastModified` | `Date` | `new Date()` | обновляется **только** в `uncoverAgent` (шифровки его не двигают!) |
| `rootGame` | `GameModel` | `this` (в конструкторе) | ссылка на корень цепочки |
| `lastGame` | `GameModel` | `this` (в конструкторе) | у корня — ссылка на последнюю игру цепочки |
| `gameInChain` | `number` | `1` | номер игры в цепочке |

Методы-хелперы цепочки: `getActiveGame()` = `rootGame.lastGame` (куда писать/откуда читать
актуальное состояние), `getMainGame()` = `rootGame`.

**Инварианты (следуют из кода, отдельными проверками не закреплены):**

- `board.length == 25` после `init()`;
- стороны на доске: ровно 1 `ASSASSIN`, 7 `NEUTRAL`, по 8 `RED`/`BLUE` + 1 дополнительная
  карточка стартовой стороне (итого 9 у стартовавшей команды, 8 у другой);
- `redLeft`/`blueLeft` равны числу **нераскрытых** агентов соответствующей стороны
  (убийца и нейтралы на счётчики не влияют);
- `move.count` — сколько агентов ещё можно раскрыть в текущем ходе;
- `isInited == false` только до первой шифровки; в этом состоянии раскрытие запрещено;
- игра завершается, когда `redLeft == 0` или `blueLeft == 0` или раскрыт `ASSASSIN`.

## 7.3. `Agent`, `GameMove`, `GameEvent`

Это **интерфейсы/типы**, а не классы (кроме `GameModel`):

```ts
interface Agent { readonly index: number; readonly name: string; side: Side; uncovered: boolean }

interface GameMove { hint: string; count: number; side: PlayerSide; isFinished: boolean; isInited: boolean }

type GameEvent = AgentUncovered | SpymasterHint | GameFinished;
interface AgentUncovered { kind: GameEventKind.AgentUncovered; index: number; side: Side }
interface SpymasterHint  { kind: GameEventKind.SpymasterHint; side: PlayerSide; hint: string; count: number }
interface GameFinished   { kind: GameEventKind.GameFinished; sideWinner: PlayerSide }
```

Enum'ы: `Side {UNKNOWN=0, RED=1, BLUE=2, ASSASSIN=3, NEUTRAL=4}` (`agent_side.ts`),
`PlayerSide = Side.RED | Side.BLUE` (`player_side.ts`),
`GameEventKind {AgentUncovered=0, SpymasterHint=1, GameFinished=2}` (`game_log_item.ts`).

Замечания:

- В `AgentUncovered` и `GameFinished` сторона — это **реальная** сторона агента/победитель.
  События уходят всем игрокам комнаты, но это допустимо: раскрытый агент — публичная
  информация, а «победитель» объявляется в конце игры.
- `GameEvent` хранится в `game.events` без ограничения длины и полностью отдаётся в
  `/status` (поле `log`) — на длинных играх лог раздувает ответ (см. [14](14-technical-debt.md)).

## 7.4. Словари (`Dictionary` / `LocalDictionaryImpl`)

Формат файла (`data/*.yaml`, копируется в `dist/data/`):

```yaml
name: GaGa Games Standard        # отображаемое имя
description: |                   # описание (многострочное)
  Стандартный набор ...
warn: true                       # опционально; только у 3-adult.yaml (18+)
words: |                         # слова через пробел/запятую/точку с запятой/переносы
  вождь подьем полис ...
```

Обработка (`local_dictionary_impl.ts::loadFromFile`):

1. `js-yaml.load` (v4);
2. `words` → `String(...)`, split по `/[\s;,]+/`, trim, отбрасывание пустых;
3. дедупликация через `Set` (в `3-adult.yaml` есть дубликат: 400 слов → 399 уникальных);
4. `warning = Boolean(doc.warn)`.

Загрузка (`GamesService.loadDictionaries`): `readdirSync(dataDir)` → фильтр `*.yaml` →
**сортировка по имени файла** → по одному `LocalDictionaryImpl` на файл. Индекс в массиве =
`dict`-параметр API. Фактический порядок: `1-gaga.yaml` (0), `2-denull.yaml` (1),
`3-adult.yaml` (2).

`getRandomWords(count)` — перемешивается массив маркеров `[true×count, false×(len-count)]`,
затем фильтрация словаря по маркерам (сохраняя исходный порядок слов). Используется для
доски (25 слов) и для `words_example` (5 слов) — **без повторного использования слов
между вызовами не гарантируется** (для доски это неважно: 25 из сотен).

## 7.5. Файл `games.json` (единственное сохранение между перезапусками)

Путь: `dist/data/games.json` (`GamesService.lastGamesFile`).

**Запись** — только по сигналам `SIGINT`/`SIGTERM` (`storeGames`):

```ts
const replacer = (key, value) =>
    key == 'lastGame' || key == 'rootGame' && value ? value.id : value;
fs.writeFileSync(this.lastGamesFile, JSON.stringify([...this.games.values()], replacer));
process.exit();
```

- Ссылочные поля `rootGame`/`lastGame` заменяются на id (иначе рекурсивный цикл);
- сериализуется **весь** `GameModel` (включая `board`, `events`, `move`, `lastModified`);
- precedence-нюанс: условие читается как `key == 'lastGame' || (key == 'rootGame' && value)` —
  для `lastGame` проверка на falsy отсутствует (на практике `lastGame` никогда не null);
- запись не атомарная (нет tmp+rename) — повреждение при падении в момент записи возможно;
  чтение при старте обёрнуто в try/catch, при ошибке игры просто не восстановятся.

**Чтение** — при старте (`loadGames`):

1. `JSON.parse` файла;
2. для каждой записи: `extract(new GameModel(), obj)` — «сырое» извлечение (GameModel без
   декораторов): примитивы маппятся по типам полей цели, `Date` (`lastModified`) — через
   `dateMapper`, массивы (`board`, `events`) — как есть (plain-объекты), вложенные объекты
   (`move`) — рекурсивно;
3. **второй проход**: ссылки `rootGame`/`lastGame` в JSON — это id (строки), поэтому после
   после первого прохода они остаются самоссылками; цикл по всем играм восстанавливает ссылки по id
   (`games.get(gameObj.rootGame)` и т.п.);
4. ошибки — warn в лог, процесс стартует без восстановленных игр.

Файл создаётся только при graceful-остановке. При `SIGKILL`/падении процесса состояние
терится (в Docker-образе `dockerfile.staged` каталог `/svc/codenames/data` объявлен VOLUME —
имеет смысл монтировать том, чтобы снимок переживал пересоздание контейнера).

## 7.6. Что НЕ хранится нигде

- Игроки/сессии/команды — нет сущностей вообще; «игрок» = WS-сокет, подписанный на комнату.
- Результат/история игр — `totalGamesPlayed` только в памяти, `games.json` перезаписывается
  на каждом останове (истории нет).
- Настройки пользователей, кэши, метрики — отсутствуют.

## 7.7. Индексы, ограничения, миграции

Применимо лишь отчасти (нет БД):

- «Индексы»: поиск игры — `Map.get(gameId)` O(1); поиск комнаты — `Map<GameId, Set<WS>>` O(1);
  обратный поиск игры сокета — `Map<WebSocket, GameId>` O(1).
- «Уникальность»: id генерируются случайно (8 символов, 58 алфавит → ~1.3·10¹⁴ вариантов);
  коллизии не проверяются (при совпадении `games.set` затрёт существующую игру —
  теоретический риск, практически ничтожный).
- «Миграции»: отсутствуют. Формат `games.json` меняется вместе с кодом; обратной
  совместимости нет (старый файл с новыми полями переживёт через «сырую» сериализацию,
  но это не гарантировано и не тестируется).
- «Правила удаления»: игры удаляются циклом очистки (1 час неактивности, вся цепочка —
  по дате последней активной игры); при удалении из `Map` ссылки `rootGame`/`lastGame`
  между оставшимися играми цепочки могут указывать на удалённые экземпляры (но цепочка
  удаляется целиком, поэтому в согласованном состоянии висячих ссылок не возникает).