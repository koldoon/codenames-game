# Модуль: компоненты игровой доски (frontend)

Каталог: `frontend/src/app/components/page-board/`. Главный экран игры. Подробнее ниже
по компонентам.

## `PageBoardComponent` (`page-board.component.ts/.html`)

**Назначение:** контейнер игрового экрана: тулбар, прогресс-бар, сетка 5×5 карточек,
панель хода.

**Входы/состояние:** читает `gameId` и `playerType` из `ActivatedRoute.paramMap`
(`playerType = Number(...)` — из URL `/game/:id/player/0|1/board`); подписки на
`gameService.game` и `gameService.playersCount` с `takeUntil(destroy$)`; локальная
копия `game` (заглушка с пустым `board` до первого эмита).

**Ключевое поведение:**

- `ngOnInit`: подписка на paramMap → `roomService.joinRoom(roomId, playerType)`;
  подписка на `game` (filter non-null) → `this.game = value` + `markForCheck`;
  подписка на `playersCount`.
- `ngOnDestroy`: `snackBar.dismiss()` + `destroy$.next()`.
- `onUncoverClick(i)` → `roomService.uncoverAgent(i)` (без локальной валидации —
  решение на сервере).
- `onNewGameClick`: если игра завершена — сразу `startNewGameInRoom()`; иначе диалог
  `NewGameConfirmPopupComponent`, при подтверждении (`value === 1`) — тоже
  `startNewGameInRoom()`. Новый раунд создаётся в той же комнате (`room:new-game`),
  доска сбрасывается у всех на месте по push `game:started` — без навигации.
- `onCopyGameLinkClick` → CDK Clipboard + snackbar.
- Адаптивный размер шрифта карточек: `@HostListener('window:resize')` + `ngAfterViewInit`
  → `cardFontSize = (offsetWidth - 32 - 32) / 5 * 0.1` (грубая формула под 5 колонок).
- `trackBy: agentId` (по имени агента) — стабильность DOM-узлов.

**Шаблон:** `mat-toolbar` (ссылка, новая игра, разделитель, статистика «N сыграно» /
«N он-лайн» / «Ждем подключения игроков...», справка, счётчики blueLeft/redLeft) →
`mat-progress-bar` (indeterminate при `httpLoadingStatusService.isLoading`) →
`mat-grid-list cols="5" rowHeight="2:0.9"` с 25 `app-agent-card` → `app-game-flow-panel`.

## `AgentCardComponent` (`agent-card/`)

**Назначение:** одна карточка 5×5.

**Входы:** `name`, `side`, `uncovered`, `uncoveringInProgress`, `fontSize`.
Публичные константы `BLUE/RED/NEUTRAL/BLACK/UNKNOWN` — для шаблона (шаблоны не видят
импорты).

**Отображение (`ngClass`):**

- фон по стороне: `agent-unknown` (белый #f8f8f8), `agent-blue` (#64b5f6),
  `agent-red` (#e57373), `agent-neutral` (#ffe0b2), `agent-black` (Assassin, #2d2828);
- `agent-uncovered` → opacity 0.2 (применяется только капитану — см. [05 §5.3](../05-frontend.md));
- `hover-effect` (тень + приподнимание) только если `side == UNKNOWN && !uncoveringInProgress`;
- текст имени виден (`show-name`) только при заданном `fontSize` (после расчёта адаптивности).

`ChangeDetectionStrategy.OnPush`; клик пробрасывает событие наверх (`(click)="onUncoverClick(i)"`
в родителе).

## `GameFlowPanelComponent` (`game-flow-panel/`)

**Назначение:** «Вести из Центра» (журнал ходов) + форма шифровки для капитана.

**Состояние:**

- `@Input('game') set setGame(value)` — setter-вход: сохраняет игру, пересобирает
  `log: LogItem[][]` (массив «ходов»), вычисляет `nextHintSide`:
  `move.isInited ? противоположная move.side : move.side`.
- `messageControl = new FormControl('')` — Reactive Forms контрол шифровки.
- `playerType` — вход; панель шифровки рендерится только при `SPYMASTER`.

**`updateGameLog()`** — преобразование `GameEvent[]` в структуру для отображения:

- `AgentUncovered` → `this.log[0].push({text: board[index].name, side})` (агент
  добавляется в **текущий** — самый свежий — ход);
- `SpymasterHint` → `this.log.unshift([{text: hint, side, count}])` (новый ход — в начало).

⚠ Хрупкость: `log[0]` предполагается существующим (первое событие игры — всегда шифровка,
так по правилам сервера); при ином порядке — TypeError. См. [14-technical-debt.md C4](../14-technical-debt.md).

**Отправка шифровки:** `onSendClick()` → `gameService.sendHint(messageControl.value)` →
`patchValue('')` + `markForCheck`. При ошибке `sendHint` rethrow'ит — очистка поля не
происходит (текст сохраняется для правки). Enter в поле inputs → то же самое
(`(enter)="onSendClick()"`).

## `LogItemComponent` (`game-flow-panel/log-item/`)

Отображение одной записи журнала: шифровка (`isHint`: текст + число совпадений) или имя
агента; окраска по стороне (`side-red/blue/assassin/neutral`). `trackBy: logItemText`
(ключ — текст записи; слова внутри доски уникальны, поэтому коллизий ключей не возникает).

## `SpymasterHintInput` (`spymaster-form-field/`)

Тонкая обёртка: `mat-form-field` (appearance legacy, floatLabel always) + `input matInput`
с `[formControl]` (контрол передаёт родитель), цвет рамки по `side`
(`form-field-blue/red`), emit `enter` при нажатии Enter. `ViewEncapsulation.None` —
стили живут в глобальном SCSS.

## `NewGameConfirmPopupComponent`

Mat-dialog без логики: предупреждение «Текущая игра еще не завершена. Операцию отменить
будет нельзя.»; кнопки «Ой, нет» (close) и «Абсолютно» (close со значением `1`).

## Связанные сервисы

`GameService` (состояние и действия), `HttpLoadingStatusService` (индикатор),
`AppRoutingNavigationService` (навигация), `Clipboard` (CDK), `MatSnackBar`, `MatDialog`.