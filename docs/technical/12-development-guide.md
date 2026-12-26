# 12. Руководство разработчика

## 12.1. Предусловия

- Node.js: **прод и CI — Node 26** (`node:26-alpine`); Angular 9 (webpack 4) на
  Node ≥ 17 собирается только с `NODE_OPTIONS=--openssl-legacy-provider` (проверено
  на Node 24 и Node 26); серверные тесты/сборка на Node 26 — проверено.
- npm (lock-файлы есть для server/; корневой и frontend lock'ов фактически нет —
  `frontend/package-lock.json` удалён в рабочем дереве, корневой пустой).
- Тесты сервера: `ts-jest@^29` + `jest@^29` установлены, запуск — `npm test` из `server/`
  (самодостаточно: сервер поднимается на эфемерном порту, см. [13-testing.md](13-testing.md)).

## 12.2. Рабочий цикл

```bash
npm install                 # зависимости обоих проектов
npm run build               # полная сборка в dist/
npm start                   # prod-запуск (порт 8095)

# или раздельно:
cd server && npm run build && npm start          # сервер
cd server && npm run start-dev                   # NODE_ENV=development
cd frontend && npm start                         # ng serve + proxy → :4000 (сервер должен слушать 4000)
```

Скрипты:

| Проект | Скрипт | Действие |
|---|---|---|
| root | `install` / `build` / `test` / `start` / `docker` / `build-docker` | оркестрация (`test` делегирует серверному jest; см. [11](11-infrastructure-and-deployment.md)) |
| server | `build` | `tsc` + `copy-node-modules` в `dist/server` |
| server | `start` / `start-dev` | запуск `dist/server/main.js` (prod / development) |
| server | `lint` | `eslint "{src,appns,libs,test}/**/*.ts" --fix` |
| server | `test` / `test:watch` / `test:record` | jest (юнит + golden-протокол); `test:record` перезаписывает эталон протокола |
| server | `format` | `prettier --write "src/**/*.ts"` |
| frontend | `start` | `ng serve --proxy-config ./proxy.conf.json` |
| frontend | `build` | `ng build --prod` |
| frontend | `test` / `test:ci` | karma 5 + jasmine (модульные тесты; см. [13](13-testing.md)) |
| frontend | `lint` | `ng lint` (tslint + codelyzer; серверные файлы исключены — у сервера свой eslint) |
| frontend | `e2e` | **нерабочая заготовка** (protractor без конфигов — осознанно не восстанавливается) |

## 12.3. Соглашения кода

### Сервер

- Имена файлов — `snake_case` (`games_service.ts`), классы — `PascalCase`, методы —
  `camelCase`, приватные поля — `private readonly` в конструкторе.
- Каждый класс-модуль вызывает `bindClass(this)` в конструкторе — все методы привязаны
  к экземпляру (можно передавать как callback без `.bind`).
- Модули-участники bootstrap'а реализуют `OnApplicationInit` и навешивают маршруты в `init()`.
- Зависимости — только через конструктор; создаются в `Application.bootstrap()` в одном месте.
- Ошибки — только через `assert.*` + `createGameError(ErrorCode.X)`; никаких ручных
  `throw new Error` в бизнес-логике (исключение — `GameModel.init` при нехватке слов).
- Логирование — `Logecom.createLogger(this.constructor.name)` (или `ClassName.name`)
  в поле класса; уровни `log/debug/info/warn/error/fatal`.
- Контракты API — в `src/api/` (отдельный файл на тип); контроллеры возвращают
  типизированные response-интерфейсы.
- Стили: prettier (`singleQuote`, `tabWidth: 4`, `printWidth: 110`), eslint
  (`@typescript-eslint/recommended` + prettier). Фактически в коде встречается и
  «старый» стиль без trailing comma / с `if (...) return;` в одну строку —
  в рабочем дереве идёт форматирование под prettier.

### Клиент

Angular-стиль: файлы компонентов `*.component.ts`, сервисы `*.service.ts`,
  селекторы `app-*`, стили — SCSS с `ViewEncapsulation` по умолчанию (кроме
  `SpymasterHintInput` — `None`).
- Стратегия изменений — почти везде `ChangeDetectionStrategy.OnPush` + ручные
  `markForCheck`/`detectChanges` при асинхронных обновлениях.
- Маршруты форматировать только через `AppRoutingNavigationService`.
- Типы контрактов импортировать из `server/src/**` (относительный путь) — **не дублировать**
  интерфейсы на фронте.
- Линт — tslint (deprecated для Angular 9; миграция на eslint не сделана).

## 12.4. Рецепты (как добавить типичную функциональность)

### Новый словарь слов

1. Создать `data/4-mydict.yaml` (имя важно — сортировка по имени определяет индекс):

   ```yaml
   name: Мой словарь
   description: |
     Описание.
   # warn: true   # если 18+
   words: |
     слово1 слово2 ... (нужно ≥ 25 уникальных)
   ```

2. `npm run build` (копирует в `dist/data/`) → перезапуск. Индекс словаря = его позиция
   в сортировке имён (клиент получает порядок из `/api/dictionaries/index` — ничего
   менять на фронте не нужно).

### Новый HTTP endpoint

1. Описать контракты в `server/src/api/http/` (request/response интерфейсы).
2. Добавить метод в сервис (`RoomsService`/`DictionariesService` или новый), используя
   `assert.*` для инвариантов и `createGameError` для кодов ошибок (при необходимости
   дополнить `ErrorCode`/`ErrorMessage`).
3. В контроллере: роут в `init()` + тонкий handler, обёрнутый в `asyncJson(...)`.
4. Убедиться, что контроллер инициализируется в `Application.bootstrap()` (если новый —
   добавить в `initModules` **до** `NotFoundController`/`FrontendController`).
5. На фронте: тип уже общий (импорт из `server/src/api/...`), добавить вызов в сервис.

Помните: REST — только вспомогательный слой (словари/статистика). Игровые операции
добавляются как socket.io-события (ниже).

### Новое socket.io-событие

1. Добавить имя в `IoEvent` и payload-типы в `server/src/api/io/room_messages.ts`
   (файл общий для сервера и фронта — контракт едет с кодом).
2. Сервер: обработчик в `RoomsGateway.onConnection` (запрос с ack → конверт `ackOk`/`ackFail`)
   или push через подписку на Subject `RoomsService` (`gameEvents$`/`playersChanged$`/
   `gameStarted$`) в `bindToRoomsEvents`.
3. Бизнес-логика — в `RoomsService` (гейтвей не содержит правил игры).
4. Клиент: обработчик в `RoomService` (конструктор — push; метод — запрос с ack-колбэком).
5. Ошибки: бросать через `assert.*`/`createGameError` — гейтвей сам превратит их в
   `{ok: false, error: {code, message}}`.

### Новая страница/маршрут

1. Компонент в `frontend/src/app/components/`, декларация в `AppModule`.
2. Маршрут в `AppRoutingNavigationService` + запись в `app-routing.module.ts`.
3. Если нужен предзагрузчик данных перед маршрутом — пример `DictionariesResolve`.

### Pixel-art тема и ассеты персонажей (редизайн 2026-12)

- **Глобальная тема** — `frontend/src/styles.scss` (блок `PIXEL ART THEME`): палитра
  (hex закомментирована в файле), `@font-face` для Press Start 2P / Play,
  оверрайды Material (`.mat-card`, кнопки, тулбар, snackbar, dialog, progress-bar,
  form-field), пиксельные скроллбары, фоновая «шахматка».
- **Персонажи карточек** — `frontend/src/assets/characters/`:
  `card-back.png`, `agent-red.png`, `agent-blue.png`, `agent-neutral.png`,
  `agent-assassin.png`. Финальные файлы — 256×256 PNG с прозрачностью, сгенерированы
  локально моделью **Qwen-Image-2.1** (`mflux-generate-qwen-2.1`, MLX): тёмно-фэнтезийный
  пиксель-стиль, бюст строго анфас с рваным краем снизу; выбор — по стенду
  `frontend/tools/character-test.html` (red 23, blue 32, neutral 43, assassin 808,
  card-back 2222). Пайплайн: `frontend/tools/character-gen/` — `generate-all.sh` /
  `generate-round2.sh` (мастера 512×512 в `raw/`), `key.sh` (хромakey фона → 256×256 в
  `keyed/`). Спецификация и промпты — **`frontend/ASSETS-SPEC.md`**; программные
  плейсхолдеры (запасной вариант) пересоздаются `node frontend/tools/generate-placeholders.js`.
  Логика показа — `AgentCardComponent.characterSrc` (картинка только при известной стороне).
- **Шрифты** — `frontend/src/assets/fonts/pixel/` (woff2, subset cyrillic+latin, OFL).
  Внешние Google Fonts CDN из `index.html` удалены — интерфейс автономен.
- **Иконки** — Material Icons не используются; пиксельные inline-SVG в
  `page-error.component.html` и `page-board.component.html`.
- Как менять палитру: hex-значения лежат в `styles.scss` (комментарий-шпаргалка) и
  дублируются в компонентных SCSS (agent-card, page-board, game-flow-panel, log-item,
  page-join, page-new-game) — менять согласованно.
- Сборка на Node ≥ 17: `NODE_OPTIONS=--openssl-legacy-provider npx ng build --prod`
  (проверено на Node 24 и Node 26 — как в Docker/CI).

## 12.5. Грабли (главные источники боли)

- **Порядок инициализации модулей** в `Application.bootstrap()` значим (404/frontend/error
  контроллеры должны регистрироваться в конце). Новый API-контроллер — в середину списка.
- **`FrontendController` перехватывает всё** (`/*`): любой новый API-маршрут, зарегистрированный
  после него, работать не будет.
- **Cross-импорты frontend → server/src**: правки в типах сервера немедленно ломают сборку
  Angular; наоборот, сервер не собирается без своего `tsc`. Держите оба проекта в синхроне.
- **`bindClass` привязывает только собственные методы прототипа** — унаследованные/стрелочные
  поля не привязываются; геттеры не привязываются.
- **Состояние комнаты — только через `RoomsService`**: `room.currentGame` меняется
  исключительно в `startNextRound`; прямое присваивание из гейтвея сломает историю и
  счётчик `gamesInRoom`.
- **Идентификатор словаря — индекс по алфавиту имён файлов**: переименование YAML-файла
  молча меняет `dictionaryId` существующих комнат (сломает закладки/клиентов, зашивших индекс).
- **Тесты сервера самодостаточны**: `npm test` из `server/` поднимает настоящий
  http+socket.io сервер на эфемерном порту (helper `test-app.ts`), случайность
  детерминирована сидом (`helpers/random.ts`). Golden-эталон протокола
  (`test/fixtures/protocol/full-game.json`) перезаписывается только осознанно:
  `npm run test:record`.
- **`rooms.json` пишется только при SIGINT/SIGTERM** — при отладке не забудьте
  останавливать сервер сигналом, а не `kill -9`, если хотите сохранить состояние.
- **Клиентский socket.io приложения — под алиасом `socket.io-client-app`** (pin 4.5.4 —
  типы 4.6+ не парсятся TS 3.8 Angular 9; см. [14-technical-debt A7](14-technical-debt.md)).
  **Не переименовывайте импорт обратно в `socket.io-client`**: socket.io-сервер karma 5
  (v2.1.1, EIO=3) отдаёт браузеру клиентский бандл из верхнего `node_modules/socket.io-client`;
  если там окажется клиент приложения 4.5.4 (EIO=4), браузеры karma не подключатся —
  тесты упадут с «have not captured in 60000 ms». Подробно — [13-testing §13.3](13-testing.md).

## 12.6. Что трогать осторожно

- `GameModel` — ядро правил; изменения ломают совместимость `rooms.json` и клиентскую
  логику отображения (события/стороны).
- Формат socket.io-событий — клиент жёстко типизирован (`api/io/room_messages.ts`),
  изменение enum'а `GameEventKind` ломает совместимость с сохранёнными событиями.
- `serialization.ts` — используется для восстановления `GameModel` из `rooms.json`;
  декораторы там не применяются нигде, кроме тестов. Любая переработка — сначала тесты.