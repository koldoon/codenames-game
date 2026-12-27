# 05. Клиентская часть (frontend)

Корень: `frontend/`. Angular **22.3.4** + Angular Material **22.3.5** (MDC) + SCSS. Сборка —
`ng build --configuration production` (AOT) в `dist/frontend`. Отличительная особенность: **11 файлов импортируют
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
  - `DictionariesResolve`, `DictionariesService`, `RoomService`, `HttpLoadingStatusService`,
    `AppRoutingNavigationService` — все как singleton'ы root-инъектора.

  Дефект: `SpymasterHintInput` указан в `declarations` **дважды** (безвредно, но опечатка).

## 5.2. Маршрутизация (`app-routing.module.ts`)

| Путь | Компонент | Примечание |
|---|---|---|
| `` (корень) | redirect → `start` | `pathMatch: 'full'` |
| `start` | `PageStartComponent` | главная |
| `rules` | `PageRulesComponent` | правила игры |
| `room/new` | `PageNewGameComponent` | `resolve: {dictionaries: DictionariesResolve}` — предзагрузка словарей до перехода |
| `room/:roomId` | redirect → `room/:roomId/join` | `pathMatch: 'full'` |
| `room/:roomId/join` | `PageJoinComponent` | выбор роли / копирование ссылки |
| `room/:roomId/player/:playerType/board` | `PageBoardComponent` | `playerType` — число (`0`/`1`) из URL |
| `game`, `game/:gameId`, `game/:gameId/join`, `game/:gameId/player/:playerType/board` | redirect → `error/404` | старые ссылки эпохи «цепочки игр» устарели (решение #1 [спеки 16](16-rooms-and-socketio.md)); явные маршруты вместо `game/**` — историческая причина: Angular 9 не матчил wildcard внутри префиксного пути (сохранено как есть) |
| `error/:code` | `PageErrorComponent` | 404/500-страницы |
| `**` | redirect → `start` | |

Форматирование маршрутов сосредоточено в `AppRoutingNavigationService`
(`app-routing-navigation.service.ts`): `toStart/toNewRoom/toRules/toRoomJoin(roomId)/
toRoomBoard(roomId, playerType)/toError(code)/getJoinLink(roomId)` (последняя возвращает
абсолютный URL `${origin}/room/${roomId}/join` для буфера обмена).

**Важно о роли:** роль (`PlayerType`) выбирается пользователем вручную на странице join
(«Капитан» / «Игрок») и уходит на сервер в `room:join`; сервер хранит её на socket-сессию
и использует для role-aware доски, но **не аутентифицирует** (доверенная роль — tech debt,
[10-authentication-and-security.md](10-authentication-and-security.md)).

## 5.3. Сервисы (`src/app/services/`)

### `RoomService` — центральный сервис состояния игры (socket.io)

Файл: `src/app/services/room.service.ts`. Заменяет старый `GameService` (rxjs `webSocket` +
REST-фолбэки); исторический разбор — [modules/frontend-game-service.md](modules/frontend-game-service.md).
Протокол — [16-rooms-and-socketio.md §16.4](16-rooms-and-socketio.md), контракт событий —
`server/src/api/io/room_messages.ts` (общий для сервера и фронта).

**Состояние (public):**

```ts
roomId: string;                                    // текущая комната (не reactive)
game = new BehaviorSubject<GameStatus | undefined>(undefined);
playerType: PlayerType;
playersCount = new BehaviorSubject(0);
```

**Socket:** единственный `io({transports: ['websocket', 'polling'], reconnectionDelay: 2000})`
на приложение (singleton root-инъектора). Heartbeat и реконнект — встроенные в socket.io
(самодельные `retryWhen`/ping-циклы больше не нужны). Версия `socket.io-client` —
`^4.8.1` (установлен 4.8.4), согласована с серверным `socket.io` ^4.8.1; протокол v4
совместим клиент↔сервер. Импорт — прямой `socket.io-client` (алиас эпохи Angular 9
`socket.io-client-app` убран вместе с пином 4.5.4).

**Реакции в конструкторе:**

- `connect` → `isConnected = true`; если `roomId` уже известен — повторный `room:join`
  (**resync**: серверный ack содержит полный снапшот состояния);
- `disconnect` → `isConnected = false`, debounce 2 c, distinct по `isConnected` →
  если всё ещё не подключены, snackbar «Плохое соединение!»;
- `room:state` → `playersCount`;
- `game:started` → `game.next(gameStatus)` (доска нового раунда сбрасывается на месте);
- `game:event` → `onGameEvent` (лог/доска/счётчики, как в старом протоколе).

**Методы:**

| Метод | Что делает |
|---|---|
| `createRoom(dictionaryIndex)` | emit `room:create {dictIndex}`; промис с `roomId` (timeout 10 c — «Server is not responding») |
| `joinRoom(roomId, playerType)` | запоминает id и роль, emit `room:join`; ack `{roomState, gameStatus}` → `playersCount` + `game`; ошибка `RoomNotFound` → `navigation.toError(404)` |
| `startNewGame()` | emit `room:new-game`; при успехе состояние приходит push'ом `game:started`; ошибки: `GameNotFinished` → snackbar «Игра ещё не закончена», `RoomNotFound` → error-страница |
| `sendHint(hint)` | emit `game:hint {message}`; при успехе скрывает snackbar; при ошибке — подсказка про формат «ОДНО СЛОВО и ЦИФРА 0–9» и **rethrow** (поле ввода остаётся нетронутым) |
| `uncoverAgent(index)` | оптимистичная проверка: если карточка уже не `UNKNOWN` — выход; emit `game:uncover {index}`; обновляет `board[index]` из ack (ставит `uncovered: false` — финальное значение придёт из `game:event`) |
| `onGameEvent` (private) | `GameEvent` → пуш события в `game.log`, обновление `move`, `board[event.index]` (сторона + `uncovered = (playerType === Spymaster)`), `blueLeft/redLeft`, emit в `game`; при `GameFinished` — snackbar |

**Тонкость отображения `uncovered`:** для `Regular`-игроков карточка «использована» показывается
сменой цвета (было `UNKNOWN`/белая → стала цветной), а класс `agent-uncovered`
(затухание до opacity 0.2) применяется только у `Spymaster`, который и так видит все стороны
сразу. Поэтому в обработчике `game:event` `uncovered` выставляется как
`playerType === Spymaster`, а сервер в status для Regular вообще не отдаёт поле `uncovered`
(см. [04-backend.md](04-backend.md#44-игровое-ядро-roomsservice--dictionariesservice)).

### `DictionariesService`

`getDictionaries()` → `GET /api/dictionaries/index`, кэширует результат в поле
`dictionaries: DictionaryDescription[]` (используется `PageNewGameComponent` и resolve'ом).

### `DictionariesResolve`

Route-resolve для `room/new`: вызывает `DictionariesService.getDictionaries()`; при ошибке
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
«Создать игру» (`toNewRoom`). Внизу — подпись автора и «Powered by Nginx, Node.js,
Angular and Material Design». `ChangeDetectionStrategy.OnPush`.

### `PageNewGameComponent` (`page-new-game/`)

Выбор словаря. `ngOnInit` берёт `dictionariesService.dictionaries` (уже загружено resolve'ом).
Рендерит кнопку на каждый словарь (`warning: true` → цвет `warn`, иначе `primary`), описание
и пример слов (`words_example.join(', ')`). Клик → `roomService.createRoom(i)` →
`navigation.toRoomJoin(roomId)`; при ошибке — snackbar «Что-то пошло не так...».

### `PageJoinComponent` (`page-join/`)

Страница «Игра создана». Читает `roomId` из `paramMap`. Кнопки:

- «Капитан» → `toRoomBoard(roomId, PlayerType.Spymaster)` (роль 1);
- «Игрок» → `toRoomBoard(roomId, PlayerType.Regular)` (роль 0);
- «Ссылка на игру» → копирует `getJoinLink(roomId)` в буфер (CDK `Clipboard`) + snackbar;
- «Назад» → `location.back()`.

### `PageBoardComponent` (`page-board/`) — главный экран

Состояние: `game` (локальная копия, инициализируется пустой заглушкой — `board` ещё undefined,
`*ngFor` по undefined терпим), `playersCount`, `playerType`, `destroy$ = new Subject()`.

`ngOnInit`:

1. подписка на `paramMap` → `playerType = Number(...)`, `roomService.joinRoom(roomId, playerType)`;
2. подписка на `roomService.game` (filter non-null, takeUntil destroy$) → `game = value` + `markForCheck`;
3. подписка на `playersCount`.

`ngOnDestroy`: dismiss snackbar + `destroy$.next()` (отписка).

Шаблон:

- `mat-toolbar`: «Ссылка на игру» (копирует в буфер), «Создать игру», статистика
  (`{gameInRoom - 1} сыграно`, `{playersCount} он-лайн` / «Ждем подключения игроков...»),
  кнопка справки (`toRules`), счётчики `blueLeft`/`redLeft`;
- `mat-progress-bar` (indeterminate) при `isLoading`;
- `mat-grid-list cols="5"` с 25 карточками `app-agent-card` (trackBy — имя агента);
- `app-game-flow-panel` с `[game]` и `[playerType]`.

Клик по карточке → `roomService.uncoverAgent(i)`.

`onNewGameClick`: если игра завершена — сразу `startNewGameInRoom()` (=
`roomService.startNewGame()`); иначе открывает `NewGameConfirmPopupComponent` (диалог
«Текущая игра еще не завершена...»), и только при подтверждении (`value === 1`) создаёт
раунд. **Новый раунд идёт в той же комнате:** ссылка не меняется, доска сбрасывается
у всех на месте по push'у `game:started` (никаких редиректов на страницу выбора
словаря, как в старой архитектуре цепочек).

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
  (окрашивается в сторону следующего хода) + кнопка «Отправить» → `roomService.sendHint(...)`
  и очистка поля. Ошибки отправляет `RoomService` (snackbar).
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
так...») и ссылку на главную. Вызывается из `RoomService` при ack-ошибке `RoomNotFound`
(в т.ч. старые ссылки `/game/...` → redirect `error/404`).

### `PageRulesComponent` (`page-rules/`)

Статичные краткие правила на русском + кнопка «Назад».

## 5.5. Управление состоянием

- Единый источник истины на клиенте — `RoomService.game` (`BehaviorSubject<GameStatus>`),
  живой singleton root-инъектора. Компоненты подписываются и делают `markForCheck`
  (OnPush-стратегия почти везде).
- Реактивных store-ов (NgRx и т.п.) нет; состояние формы — `FormControl` в
  `GameFlowPanelComponent`.
- Локальное хранение (localStorage/sessionStorage/cookies) **не используется вообще**
  (проверено поиском): `roomId` живёт только в URL и в памяти сервиса. Обновление страницы
  на `/room/:id/player/:type/board` заново инициализирует состояние из ack `room:join`
  (полный снапшот — resync).

## 5.6. Взаимодействие с backend и обработка ошибок

- Игровой API — socket.io (`/socket.io/`, transports websocket+polling); REST — только
  `/api/dictionaries/index` (resolve `room/new`). В dev `/api/*` и `/socket.io/*`
  проксируются `proxy.conf.json` на `http://127.0.0.1:4000`.
- Ошибки обрабатываются точечно в `RoomService` по ack-кодам (`RoomNotFound` → страница
  ошибки; `WrongSpymasterHint`/`UncoverNotAllowed`/`GameNotFinished` → тематические
  snackbars; прочее → общий snackbar), а не централизованно.
- Авторизации в запросах нет (нет токенов/заголовков); HTTP-interceptor добавляет только
  индикацию загрузки (для dictionary-запроса).

## 5.7. Ключевые пользовательские сценарии (end-to-end)

### Создание игры

1. `/start` → «Создать игру» → `/room/new` (resolve предзагружает словари).
2. Клик по словарю → `RoomService.createRoom(dict)` → socket.io `room:create {dictIndex}` →
   сервер создаёт `Room` + первый раунд, ack `{roomId}`.
3. Клиент → `/room/:roomId/join` (`PageJoinComponent`).

### Вход в игру и выбор роли

4. «Капитан»/«Игрок» → `/room/:roomId/player/0|1/board` (`PageBoardComponent`).
5. `ngOnInit` → `RoomService.joinRoom` → socket.io `room:join {roomId, playerType}` →
   ack `{roomState, gameStatus}` (доска с учётом роли); остальным членам комнаты уходит
   push `room:state` (счётчик «N он-лайн»).

### Ход игры

6. Капитан вводит «слово N» → `game:hint` → сервер валидирует, `commitHint`,
   ack `move`; всем в комнате приходит push `game:event` (SpymasterHint).
7. Игрок кликает карточку → `game:uncover` → сервер проверяет право раскрытия,
   ack `agent`; push `game:event` (AgentUncovered) всем; клиент обновляет карточку и лог.
8. При завершении (все агенты команды / убит убийца) — push `game:event` (GameFinished) →
   snackbar «Игра завершена...».

### Продолжение той же компанией (новый раунд в комнате)

9. На доске «Создать игру» (с подтверждением, если игра не завершена) →
   `roomService.startNewGame()` → `room:new-game {roomId}` → сервер создаёт следующий
   раунд в той же комнате (`gamesInRoom++`) и рассылает push `game:started` (доска
   role-aware) → клиенты сбрасывают доску **на месте, без смены URL и навигации**.
   Счётчик «N сыграно» = `gameInRoom - 1`.

### Разрыв соединения

10. Соединение падает → socket.io переподключается сам (`reconnectionDelay: 2000`);
    после reconnect клиент заново шлёт `room:join` — ack с полным снапшотом восстанавливает
    состояние (resync). Если не reconnect'ился за 2 с — snackbar «Плохое соединение!».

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
- База — Angular Material 22 (MDC-компоненты; тема — M2-схема `mat.m2-define-*`,
  indigo/pink/red палитры); пиксельный стиль наложен глобальными оверрайдами
  в `styles.scss`. С Material 17 legacy-\* компоненты удалены, DOM — MDC
  (`.mat-mdc-*`): оверрайд-хуки подняты префиксом `body` (иначе runtime-стили
  MDC, инъектируемые позже глобального CSS, выигрывают при равной
  специфичности); цвета поля шифровки — через MDC-токены
  `--mat-form-field-filled-*` на хсте `.hint-input`
  (компонентные SCSS + токены).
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
- Анимации — CSS-переходы и Material ripple (мёртвая зависимость `gsap` удалена, декабрь 2026).
- Весь UI на русском, включая тексты ошибок/snackbar'ов (разговорный стиль: «Тваю ж мать!»,
  «Огонь!», «Супер!»).