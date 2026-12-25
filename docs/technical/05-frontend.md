# 05. Клиентская часть (frontend)

Корень: `frontend/`. Angular **9.1.3** + Angular Material **9.2.1** + SCSS. Сборка —
`ng build --prod` (AOT) в `dist/frontend`. Отличительная особенность: **11 файлов импортируют
типы и enum'ы напрямую из `server/src/**`** по относительным путям (например,
`'../../../../../../server/src/model/agent_side'`) — контракты API не дублируются, но сборка
фронтенда невозможна без исходников сервера в репозитории.

## 5.1. Bootstrap и корень

- `src/main.ts` — `enableProdMode()` (если `environment.production`) +
  `platformBrowserDynamic().bootstrapModule(AppModule)`.
- `src/app/app.component.ts` — тривиальный: только `<router-outlet>`.
- `src/app/app.module.ts` — декларации всех компонентов, импорт Material-модулей
  (badge, button, card, checkbox, chips, core/ripple, dialog, divider, form-field, grid-list,
  icon, input, progress-bar, snack-bar, toolbar, form-field, input, ReactiveFormsModule,
  ClipboardModule из CDK, BrowserAnimationsModule), провайдеры:
  - `HTTP_INTERCEPTORS` → `HttpLoadingStatusInterceptor` (multi: true);
  - `DictionariesResolve`, `DictionariesService`, `GameService`, `HttpLoadingStatusService`,
    `AppRoutingNavigationService` — все как singleton'ы root-инъектора.

  Дефект: `SpymasterHintInput` указан в `declarations` **дважды** (безвредно, но опечатка).

## 5.2. Маршрутизация (`app-routing.module.ts`)

| Путь | Компонент | Примечание |
|---|---|---|
| `` (корень) | redirect → `start` | `pathMatch: 'full'` |
| `start` | `PageStartComponent` | главная |
| `rules` | `PageRulesComponent` | правила игры |
| `game/new` | `PageNewGameComponent` | `resolve: {dictionaries: DictionariesResolve}` — предзагрузка словарей до перехода |
| `game/:gameId` | redirect → `game/:gameId/join` | |
| `game/:gameId/join` | `PageJoinComponent` | выбор роли / копирование ссылки |
| `game/:gameId/player/:playerType/board` | `PageBoardComponent` | `playerType` — число (`0`/`1`) из URL |
| `error/:code` | `PageErrorComponent` | 404/500-страницы |
| `**` | redirect → `start` | |

Форматирование маршрутов сосредоточено в `AppRoutingNavigationService`
(`app-routing-navigation.service.ts`): `toStart/toNewGame/toRules/toJoinGame(gameId)/
toGameBoard(gameId, playerType)/toError(code)/getJoinLink(gameId)` (последняя возвращает
абсолютный URL `${origin}/game/${gameId}/join` для буфера обмена).

**Важно о роли:** роль (`PlayerType`) живёт в URL и выбирается пользователем вручную на
странице join («Капитан» / «Игрок»). Сервер роль не проверяет и не запоминает — это просто
параметр отображения (см. [10-authentication-and-security.md](10-authentication-and-security.md)).

## 5.3. Сервисы (`src/app/services/`)

### `GameService` — центральный сервис состояния игры

Разбор построчно — [modules/frontend-game-service.md](modules/frontend-game-service.md).
Суть:

**Состояние (public):**

```ts
gameId: string;                                   // текущая игра (не reactive)
game = new BehaviorSubject<GameStatus | undefined>(undefined);
playerType: PlayerType;
playersCount = new BehaviorSubject(0);
```

**WebSocket:** единственный `gameStream$ = webSocket<Message>({url: getWebSocketUrl('/api/stream'),
openObserver: connected$, closeObserver: disconnected$})`. RxJS 6 `webSocket` автоматически
переподключается: `gameStream$.pipe(retryWhen(errors => errors.pipe(delay(2000)))` — retry
через 2 секунды после ошибки.

**Реакции в конструкторе:**

- `connected$` → `isConnected = true`, `getGameStatus()` + `joinGameStream()`
  (при каждом (пере)подключении клиент заново запрашивает статус и подписывается на комнату);
- `disconnected$` → `isConnected = false`, debounce 2 c, distinct по `isConnected` →
  если всё ещё не подключены, snackbar «Плохое соединение!»;
- `gameStream$` → `onGameStreamMessage(msg)`.

**Методы:**

| Метод | Что делает |
|---|---|
| `createNewGame(dictionaryIndex)` | `GET /api/games/create` с параметрами `{from: gameId, dict}` (через `cleanHttpParams` — вырезает null/undefined); возвращает промис ответа |
| `joinGame(gameId, playerType)` | запоминает id и роль, `getGameStatus()` + `joinGameStream()` |
| `sendHint(hint)` | `POST /api/games/:id/commit-code {message: hint}`; при успехе скрывает snackbar; при ошибке — `onSendHintError` (400 → подсказка про формат «ОДНО СЛОВО и ЦИФРА 0–9»; иначе общий error) и **rethrow** |
| `uncoverAgent(index)` | оптимистичная проверка: если карточка уже не `UNKNOWN` — выход; `GET .../agents/:index/uncover`; обновляет `board[index]` в `game` (ставит `uncovered: false` — финальное значение придёт из WS-события) |
| `getGameStatus()` (private) | `GET .../status?player=${playerType}`; если `game.id !== gameId` (цепочка!) — re-join на фактический id; если игра завершена — snackbar |
| `onGameStreamMessage` | `GameEvent` → пуш события в `game.log`, обновление `move`, `board[event.index]` (сторона + `uncovered = (playerType === Spymaster)`), `blueLeft/redLeft`, emit в `game`; при `GameFinished` — snackbar; `PlayerJoined/Left` → `playersCount`; `JoinGame` → `navigation.toJoinGame(msg.gameId)` (редирект на новую игру цепочки) |

**Тонкость отображения `uncovered`:** для `Regular`-игроков карточка «использована» показывается
сменой цвета (было `UNKNOWN`/белая → стала цветной), а класс `agent-uncovered`
(затухание до opacity 0.2) применяется только у `Spymaster`, который и так видит все стороны
сразу. Поэтому в WS-обработчике `uncovered` выставляется как `playerType === Spymaster`,
а в REST-статусе сервер для Regular вообще не отдаёт поле `uncovered`
(см. [04-backend.md](04-backend.md#44-games-service-srcappservicesgames_servicets-ядро)).

### `DictionariesService`

`getDictionaries()` → `GET /api/dictionaries/index`, кэширует результат в поле
`dictionaries: DictionaryDescription[]` (используется `PageNewGameComponent` и resolve'ом).

### `DictionariesResolve`

Route-resolve для `game/new`: вызывает `DictionariesService.getDictionaries()`; при ошибке
показывает snackbar «Что-то пошло не так: Не получается создать игру» и `throwError(err)`
(переход отменяется).

### `HttpLoadingStatusService` + `HttpLoadingStatusInterceptor`

Глобальный индикатор загрузки: interceptor на каждый запрос делает `setStatus(true)`,
по завершению (`finalize`) — `setStatus(false)`; сервис ведёт счётчик `state`,
дебаунсит изменения на 150 мс и отдаёт наружу через `isLoading: BehaviorSubject(0)`.
На доске это `mat-progress-bar mode="indeterminate"` + блокировка hover-эффекта карточек.
Дефект типизации: `isLoading` объявлен как `BehaviorSubject(0)` (число), а в шаблонах
используется как boolean (`*ngIf="httpLoadingStatusService.isLoading|async"`) — работает,
но враньё типов.

## 5.4. Компоненты (`src/app/components/`)

### `PageStartComponent` (`page-start/`)

Стартовая страница: карточка с описанием игры, кнопки «Как играть?» (`toRules`) и
«Создать новую игру» (`toNewGame`). Внизу — подпись автора и «Powered by Nginx, Node.js,
Angular and Material Design». `ChangeDetectionStrategy.OnPush`.

### `PageNewGameComponent` (`page-new-game/`)

Выбор словаря. `ngOnInit` берёт `dictionariesService.dictionaries` (уже загружено resolve'ом).
Рендерит кнопку на каждый словарь (`warning: true` → цвет `warn`, иначе `primary`), описание
и пример слов (`words_example.join(', ')`). Клик → `gamesService.createNewGame(i)` →
`navigation.toJoinGame(gameId)`; при ошибке — snackbar «Что-то пошло не так...».

### `PageJoinComponent` (`page-join/`)

Страница «Игра создана». Читает `gameId` из `paramMap`. Кнопки:

- «Капитан» → `toGameBoard(gameId, PlayerType.Spymaster)` (роль 1);
- «Игрок» → `toGameBoard(gameId, PlayerType.Regular)` (роль 0);
- «Ссылка на игру» → копирует `getJoinLink(gameId)` в буфер (CDK `Clipboard`) + snackbar;
- «Назад» → `location.back()`.

### `PageBoardComponent` (`page-board/`) — главный экран

Состояние: `game` (локальная копия, инициализируется пустой заглушкой — `board` ещё undefined,
`*ngFor` по undefined терпим), `playersCount`, `playerType`, `destroy$ = new Subject()`.

`ngOnInit`:

1. подписка на `paramMap` → `playerType = Number(...)`, `gameService.joinGame(gameId, playerType)`;
2. подписка на `gameService.game` (filter non-null, takeUntil destroy$) → `game = value` + `markForCheck`;
3. подписка на `playersCount`.

`ngOnDestroy`: dismiss snackbar + `destroy$.next()` (отписка).

Шаблон:

- `mat-toolbar`: «Ссылка на игру» (копирует в буфер), «Создать новую игру», статистика
  (`{gameInChain - 1} сыграно`, `{playersCount} он-лайн` / «Ждем подключения игроков...»),
  кнопка справки (`toRules`), счётчики `blueLeft`/`redLeft`;
- `mat-progress-bar` (indeterminate) при `isLoading`;
- `mat-grid-list cols="5"` с 25 карточками `app-agent-card` (trackBy — имя агента);
- `app-game-flow-panel` с `[game]` и `[playerType]`.

Клик по карточке → `gameService.uncoverAgent(i)`.

`onNewGameClick`: если игра завершена — сразу `createNewLinkedGame()` (= `toNewGame()`);
иначе открывает `NewGameConfirmPopupComponent` (диалог «Текущая игра еще не завершена...»),
и только при подтверждении (`value === 1`) уходит на `game/new`. **Важно:** при переходе
`GameService.gameId` уже содержит текущую игру, поэтому `createNewGame` уйдёт с параметром
`from=<текущая игра>` — новая игра линкуется в цепочку.

Адаптивность: `@HostListener('window:resize')` пересчитывает `cardFontSize`
(ширина контейнера → размер шрифта карточек), `ngAfterViewInit` вызывает его же.

### `AgentCardComponent` (`page-board/agent-card/`)

Отображает карточку в pixel-art оформлении (редизайн 2026-12):
`@Input name/side/uncovered/uncoveringInProgress/fontSize` + геттер `characterSrc`
(сторона → пиксельный персонаж из `assets/characters/`, для `UNKNOWN` — `null`).

Скрытая карточка (`side == UNKNOWN`): пергаментный фон #e8dcc0 с клеткой и полупрозрачный
герб-рубашка `card-back.png`. Раскрытая: фон по стороне (`agent-red` #e05656, `agent-blue`
#5b9bd5, `agent-neutral` #ffe0b2, `agent-black` #2d2828) **и изображение персонажа стороны** —
картинка появляется только когда сторона известна (капитану сразу, игроку — после раскрытия),
утечки информации нет. `agent-uncovered` → opacity 0.35 + grayscale (использованные у капитана);
`hover-effect` (приподнимание + пиксельная тень) только если сторона UNKNOWN и нет активной
загрузки. Слово внизу карточки (Play 700, uppercase, ellipsis), появляется (`show-name`)
только после расчёта адаптивного `fontSize`. Пиксельные рамки/тени: `border: 3px solid
#14121f`, `box-shadow`, `image-rendering: pixelated`, переходы через `steps()`. `OnPush`.
Финальные ассеты персонажей — 256×256 PNG с прозрачностью, сгенерированы локально
(Qwen-Image-2.1 через mflux, выбор по стенду `frontend/tools/character-test.html`;
выбрано: red 23, blue 32, neutral 43, assassin 808, card-back 2222). Спецификация и
промпты — `frontend/ASSETS-SPEC.md`; пайплайн генерации/хромakey — `frontend/tools/character-gen/`
(`generate-all.sh`, `generate-round2.sh`, `key.sh`); программные плейсхолдеры пересоздаются
скриптом `frontend/tools/generate-placeholders.js` (запасной вариант).

### `GameFlowPanelComponent` (`page-board/game-flow-panel/`)

Панель «Вести из Центра» + управление капитана.

- `@Input('game') set setGame(value)` — setter: сохраняет игру, пересобирает лог
  (`updateGameLog`), вычисляет `nextHintSide`: если ход уже инициализирован — противоположная
  стороне текущего хода, иначе — сторона первого хода.
- `log: LogItem[][]` — массив «ходов»: каждый `SpymasterHint` создаёт новый «ход» (unshift),
  раскрытые агенты добавляются в текущий (первый) ход. **Хрупкость:** `this.log[0].push(...)`
  предполагает, что первое событие в логе всегда шифровка (так и есть по правилам сервера —
  раскрывать агентов можно только после `commit-code`), иначе будет TypeError
  (см. [14-technical-debt.md](14-technical-debt.md)).
- Форма шифровки видна только при `playerType == SPYMASTER`: `app-spymaster-hint-input`
  (окрашивается в сторону следующего хода) + кнопка «Отправить» → `gameService.sendHint(...)`
  и очистка поля. Ошибки отправляет `GameService` (snackbar).
- `LogItemComponent` рендерит запись: шифровка (текст + число) или имя агента, с окраской
  по стороне.

### `SpymasterHintInput` (`spymaster-form-field/`)

Тонкая обёртка над `mat-form-field` + `input` с `[formControl]` (контрол создаёт родитель —
`GameFlowPanelComponent.messageControl = new FormControl('')`), emit'ит `enter` при Enter.
`ViewEncapsulation.None` (стили глобальные).

### `NewGameConfirmPopupComponent`

Mat-dialog без логики: «Ой, нет» (close без значения) / «Абсолютно» (close со значением 1).

### `PageErrorComponent` (`page-error/`)

Читает `code` из параметра маршрута (по умолчанию 500), отображает сообщение из
`codeToMessage` (404: «Похоже, ссылка на эту игру уже устарела...»; 500: «Что-то пошло не
так...») и ссылку на главную. Вызывается из `GameService.onGetGameStatusError` при 404.

### `PageRulesComponent` (`page-rules/`)

Статичные краткие правила на русском + кнопка «Назад».

## 5.5. Управление состоянием

- Единый источник истины на клиенте — `GameService.game` (`BehaviorSubject<GameStatus>`),
  живой singleton root-инъектора. Компоненты подписываются и делают `markForCheck`
  (OnPush-стратегия почти везде).
- Реактивных store-ов (NgRx и т.п.) нет; состояние формы — `FormControl` в
  `GameFlowPanelComponent`.
- Локальное хранение (localStorage/sessionStorage/cookies) **не используется вообще**
  (проверено поиском): `gameId` живёт только в URL и в памяти сервиса. Обновление страницы
  на `/game/:id/player/:type/board` заново инициализирует состояние из REST-статуса.

## 5.6. Взаимодействие с backend и обработка ошибок

- API-клиент — `HttpClient` с относительными URL (`/api/...`); в dev всё проксируется
  `proxy.conf.json` на `http://127.0.0.1:4000` (и WS на `ws://127.0.0.1:4000`).
- Ошибки обрабатываются точечно в `GameService` (400 → подсказка по шифровке; 404 →
  страница ошибки; прочее → общий snackbar), а не централизованно.
- Авторизации в запросах нет (нет токенов/заголовков); interceptor добавляет только
  индикацию загрузки.

## 5.7. Ключевые пользовательские сценарии (end-to-end)

### Создание игры

1. `/start` → «Создать новую игру» → `/game/new` (resolve предзагружает словари).
2. Клик по словарю → `GameService.createNewGame(dict)` → `GET /api/games/create?dict=N`
   (`from` отсутствует) → сервер создаёт `GameModel`, возвращает `{gameId}`.
3. Клиент → `/game/:gameId/join` (`PageJoinComponent`).

### Вход в игру и выбор роли

4. «Капитан»/«Игрок» → `/game/:gameId/player/0|1/board` (`PageBoardComponent`).
5. `ngOnInit` → `GameService.joinGame` → `GET /status?player=T` (доска с учётом роли) +
   WS `JoinGame` → сервер отвечает `PlayerJoined`.

### Ход игры

6. Капитан вводит «слово N» → `POST /commit-code` → сервер валидирует, `commitHint`,
   возвращает `move`; всем в комнате приходит WS `GameEvent(SpymasterHint)`.
7. Игрок кликает карточку → `GET /agents/:i/uncover` → сервер проверяет право раскрытия,
   обновляет доску; WS `GameEvent(AgentUncovered)` всем; клиент обновляет карточку и лог.
8. При завершении (все агенты команды / убит убийца) — WS `GameEvent(GameFinished)` →
   snackbar «Игра завершена...».

### Продолжение той же компанией (цепочка игр)

9. На доске «Создать новую игру» (с подтверждением, если игра не завершена) → `/game/new`
   → `createNewGame` с `from=<текущая игра>` → сервер линкует новую игру в цепочку и
   рассылает старым игрокам WS `JoinGame(gameId=new)` → клиент редиректит на
   `/game/:newId/join`. Счётчик «N сыграно» = `gameInChain - 1`.

### Разрыв соединения

10. WS падает → `retryWhen(delay 2000)` переподключается; при успешном reopen снова
    `getGameStatus()` + `joinGameStream()` (состояние восстанавливается из REST).
    Если не reconnect'ился за 2 с — snackbar «Плохое соединение!».

## 5.8. UI-особенности

- **Pixel-art тема** (редизайн 2026-12): тёмный фон #1a1c2c с пиксельной «шахматкой»,
  панели #262b45 с контуром #14121f и «объёмными» пиксельными тенями (`box-shadow ... 0 4px 0`),
  скругления = 0, переходы кнопок через `steps()`. Шрифты self-hosted: **Press Start 2P**
  (заголовки/кнопки/лейблы) и **Play** (текст/слова на карточках, веса 400/700), оба с полной
  кириллицей (проверено fontTools). История выбора основного шрифта: Pixelify Sans — бракованный
  кириллический subset у Google (не хватало О, П и ещё 7 глифов, текст «рвался» на monospace-
  фолбэк); Handjet — покрытие полное, но слишком узкий (condensed). Итоговый выбор — **Play**,
  подтверждён сравнительным стендом `frontend/tools/font-test.html`;
  подключены `@font-face` в `styles.scss` из `src/assets/fonts/pixel/`. Внешние CDN
  (Google Fonts) больше не используются.
- Палитра команд: красный #e05656, синий #5b9bd5, нейтральный #ffe0b2, убийца #2d2828,
  скрытая карточка — пергамент #e8dcc0. Золотой акцент «Центра» #ffd479 (заголовки панели
  хода, ссылки, счётчик «сыграно»).
- База — Angular Material 9 (indigo/pink/red палитры темы); пиксельный стиль наложен
  глобальными оверрайдами в `styles.scss` (`.mat-card`, `.mat-*-button`, `mat-toolbar`,
  snackbar, dialog, progress-bar, form-field) + компонентные SCSS.
- Персонажи карточек: `src/assets/characters/*.png` (5 файлов: рубашка + 4 стороны),
  финальные — AI-генерация Qwen-Image-2.1 (mflux), 256×256 с прозрачностью;
  спецификация и промпты — `frontend/ASSETS-SPEC.md`, пайплайн генерации —
  `frontend/tools/character-gen/`, запасные плейсхолдеры —
  `frontend/tools/generate-placeholders.js`.
- Доска — CSS Grid (`grid-template-rows: auto auto 1fr auto`), карточки в `mat-grid-list`
  5 колонок с относительной высотой строки `2:0.9`.
- **Адаптив под мобильные** (добавлен 2026-12): `min-width: 780px` у доски убран; на
  мобильных доска занимает всю ширину, но вписывается по высоте (`max-width:
  calc((100dvh - 86px) * 2.22)` для тач-ландшафта; десктоп: `min(1100px,
  calc((100dvh - 260px) * 2.2))`); компактный тулбар `< 760px` / `< 480px`; панель
  «Вести из Центра» на узких экранах — выдвижной drawer справа (`.flow-drawer`) с
  кнопкой в шапке и бейджем непрочитанного; в портрете оверлей «поверни телефон»
  (dismiss-ится кнопкой); hover-эффекты карточек только на `@media (hover: hover)`;
  размер слова на карточке ограничен 10–26px (`onBoardResized`).
- **PWA standalone** (2026-12): `src/assets/manifest.webmanifest` (`display:
  standalone`, `orientation: landscape`), иконки 192/512/180 из рубашки карточки,
  `viewport-fit=cover` + `env(safe-area-inset-*)` под «вырез». Единственный
  надёжный способ играть на iPhone без панелей Safari; hide-on-scroll через
  scroll-sentinel опробован и отменён (на iOS 26 landscape верхняя панель не
  прячется; sentinel убран решением владельца).
- Иконки: Material Icons не используются; две иконки заменены пиксельными inline-SVG
  (грустная морда на `page-error`, «?»-справка на доске).
- `browserslist`: >0.5%, last 2 versions, Firefox ESR, not dead, not IE 9–11.
- Анимации — CSS-переходы и Material ripple; `gsap` не используется.
- Весь UI на русском, включая тексты ошибок/snackbar'ов (разговорный стиль: «Тваю ж мать!»,
  «Огонь!», «Супер!»).