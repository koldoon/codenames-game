# 01. Обзор проекта

## 1.1. Назначение

**codenames-game** — веб-реализация настольной игры Codenames для игры по сети:
один игрок становится «Капитаном» (он видит принадлежность всех карточек на доске 5×5 и
передаёт командам словесные шифровки), остальные — «Игроками» (видят только раскрытые карточки).
Цель — первой раскрыть всех своих агентов, не наткнувшись на «убийцу» (Assassin).

Характерные особенности, задающие всю архитектуру:

- **Партийная игра без регистрации.** Нет аккаунтов, нет БД, нет сессий. Игра — это запись
  в `Map<GameId, GameModel>` в памяти процесса; идентификатор игры (8 символов) живёт в URL
  и передаётся участникам ссылкой.
- **Один серверный процесс обслуживает всё**: HTTP API, WebSocket-стрим событий и раздачу
  собранного фронтенда.
- **Живучесть — best effort.** Игры живут в памяти и удаляются через час неактивности;
  при graceful-остановке состояние сбрасывается в файл и восстанавливается при рестарте.
  горизонтального масштабирования нет (см. [14-technical-debt.md](14-technical-debt.md)).
- **Русскоязычный продукт**: интерфейс и словари слов на русском.

Проект — хобби/портфолио автора `koldoon` (2020 г.). Фактическое прод-развёртывание
(проверено 2026-12-25, подробности — [11 §11.10](11-infrastructure-and-deployment.md)):
сервис работает **в Docker на хосте `shark`** (`192.168.42.2`, локальная сеть); хост
проброшен наружу и виден как [https://codenames.koldoon.ru](https://codenames.koldoon.ru)
(ссылка также есть в README и в подписи на стартовой странице клиента). Из локальной сети
домен недоступен (на роутере нет hairpin DNAT), но сервис напрямую доступен по
`http://192.168.42.2:8095`.

⚠ **Важно:** на бою развёрнут образ `codenames:latest` (сборка 2020-08-21) с версией
**`39cc483-42`** — этого коммита **нет в репозитории и на GitHub** (источник утерян).
Ближайший источник — ветка `origin/mongodb-support` с несколькими отличиями; Mongo/rooms-код
внутри образа не подключён к работающему приложению — игра работает in-memory, как описано
в этой документации (проверка и детали — [11 §11.10](11-infrastructure-and-deployment.md),
риски — [14-technical-debt.md A6](14-technical-debt.md)).

## 1.2. Состояние репозитория

| Параметр | Значение |
|---|---|
| Ветка | `master` (единственная локальная) |
| HEAD | `441e350` — «[fix] Docker image staged build (cp)», 2020-06-12 |
| История | ~60 коммитов, апрель–июнь 2020; стиль сообщений: `[+]`/`[^]`/`[fix]`/`[ref]` + `[backend]`/`[frontend]`/`[ui]`/`[logger]`/`[tests]` |
| Удалённые ветки | `origin/mongodb-support` (законсервированный эксперимент: room-модель, MongoDB-транспорт логгера, обновления Angular — **не** мержился), ~18 dependabot-веток |
| Рабочее дерево | **грязное**: незакоммиченная модернизация зависимостей сервера (см. ниже) + удалён `frontend/package-lock.json` |

### Незакоммиченные изменения (важно для продолжения разработки)

В рабочем дереве по сравнению с HEAD изменены (проверено `git diff`):

- `server/package.json`: `js-yaml` 3→4, `typescript` 3.9→5.2, `eslint` 7→8 (+`@typescript-eslint` 2→6),
  `jest` 25→29, `pm2` 4→5, `prettier` (добавлен `printWidth: 110`); **удалён `ts-jest`** из
  devDependencies (при этом `server/jest.config.js` всё ещё использует `preset: 'ts-jest'` —
  из-за этого тесты сейчас не запускаются, см. [13-testing.md](13-testing.md));
- `server/src/core/serialization.ts`, `serialize_error.ts`, `bind_class.ts`, `async_delay.ts`,
  `api_error.ts`, `model/local_dictionary_impl.ts` — форматирование/prettier + правки под TS 5
  (приведения типов, `@ts-ignore`);
- `server/tsconfig.json`, корневой `package-lock.json`, `server/package-lock.json`.

Документация в `docs/technical/` описывает состояние **рабочего дерева** (т.е. с этими
изменениями), а не чистого HEAD. Функционально изменения косметические (кроме удаления `ts-jest`).

## 1.3. Технологический стек

### Сервер (`server/`)

| Технология | Версия | Роль |
|---|---|---|
| Node.js | образы `node:12` / `mhart/alpine-node:slim-12` (Docker); локально проверено на Node 24 | рантайм |
| TypeScript | ^5.2.2 (в HEAD был ^3.9.3), target `es2017`, `strict: true` | язык |
| Express | ^4.17.1 | HTTP-фреймворк, раздача статики и SPA-fallback |
| socket.io | ^4.8.1 | realtime-транспорт (`/socket.io/`, websocket+polling, heartbeat) |
| helmet | ^3.22.0 | security-заголовки (дефолтные настройки) |
| compression | ^1.7.4 | gzip-сжатие ответов |
| http-errors | ^1.7.3 | генерация HTTP-ошибок (404/400); гейтвей превращает их в ack-ошибки |
| js-yaml | ^4.1.0 | парсинг словарей (`data/*.yaml`) |
| rxjs | ^6.5.5 | только `Subject` для внутренней шины событий (gameEvents$, playersChanged$, gameStarted$) |
| shuffle-array | ^1.0.1 | перемешивание слов и сторон на доске |
| bytes, pretty-ms, dateformat, colors, on-finished | — | утилиты логгера/статистики |
| Jest | ^29.7.0 (конфиг `preset: ts-jest`, но `ts-jest` не установлен) | тесты |
| ESLint + Prettier | ^8.53 / ^2.0.5 | линт/формат (`server/.eslintrc.js`, `server/.prettierrc`) |
| pm2 | ^5.3.0 | в devDependencies, **не используется ни одним скриптом** |

Сборка: `tsc` → `dist/server`, затем `copy-node-modules` копирует `node_modules` внутрь
`dist/server` (самодостаточный артефакт для Docker); `postbuild` копирует `data/` и пишет
git-коммит в `dist/server/version`.

### Клиент (`frontend/`)

| Технология | Версия | Роль |
|---|---|---|
| Angular | ~9.1.3 (core, router, forms, platform-browser) | SPA-фреймворк |
| Angular Material + CDK | ^9.2.1 | UI-кит (карты, тулбар, snack-bar, dialog, grid-list) |
| TypeScript | ~3.8.3 | язык (отличается от серверного!) |
| rxjs | ~6.5.5 | `BehaviorSubject`, debounce/distinct для индикатора соединения |
| socket.io-client-app (алиас `socket.io-client`) | 4.5.4 (pin!) | realtime-клиент; 4.6+ не собирается на TypeScript 3.8 (типы с variadic tuple types). Алиас обязателен: верхнее имя `socket.io-client` в node_modules отдано клиентскому бандлу karma (см. [12-development-guide](12-development-guide.md)) |
| zone.js | ~0.10.3 | зоны Angular |
| gsap | ^3.2.6 | **объявлен в зависимостях, но в коде не импортируется** (мёртвая зависимость) |
| tslint / codelyzer | ~6.1.2 / ^5.2.2 | линт (deprecated-инструмент для Angular 9) |
| Jasmine/Karma/Protractor | в devDependencies | **нерабочие заготовки**: нет `karma.conf.js`, `tsconfig.spec.json`, `protractor.conf.js`, нет цели `test` в `angular.json` |

Сборка: `ng build --prod` (AOT) → `dist/frontend` (см. `outputPath` в `frontend/angular.json`).

### Инфраструктура

- Docker: два Dockerfile (`dockerfile` — из готового `dist/`; `dockerfile.staged` —
  multi-stage сборка из исходников). Рабочий путь — `dockerfile.staged` (README, §«Build Docker image only»).
- `docker-compose.yaml` — есть, но в текущем виде сломан (см. [11](11-infrastructure-and-deployment.md)).
- CI/CD отсутствует (нет `.github/`, `.gitlab-ci.yml` и т.п.).
- Реверс-прокси в проде — nginx (на это указывают README, подпись на стартовой странице и
  комментарий в `games_gateway.ts` о необходимости ping'ать клиентов за прокси). 

## 1.4. Точки входа

| Компонент | Файл | Что делает |
|---|---|---|
| Сервер (prod) | `server/src/main.ts` → `dist/server/main.js` | настраивает логгер, создаёт `Application(port)` |
| Bootstrap сервера | `server/src/app/application.ts` | создаёт Express+WS, собирает зависимости, инициализирует модули, слушает порт |
| Клиент | `frontend/src/main.ts` | `platformBrowserDynamic().bootstrapModule(AppModule)` |
| Корневой компонент | `frontend/src/app/app.component.ts` | просто `<router-outlet>` |

## 1.5. Конфигурация

Единственная точка чтения `process.env` — `server/src/config.ts`:

```ts
export const config = {
    nodeEnv: (process.env.NODE_ENV || 'development') as NodeEnv,   // 'production' | 'development'
    colorize: (process.env.NO_CONSOLE_COLORS || '0') == '0',       // цвета в консоли
    httpPort: (process.env.CODENAMES_HTTP_PORT || '8095')          // порт HTTP+WS
};
```

Переменные окружения:

| Переменная | По умолчанию | Влияние |
|---|---|---|
| `NODE_ENV` | `development` | `production` — убирает `stack` из ответов об ошибках (`errors_controller.ts`) |
| `CODENAMES_HTTP_PORT` | `8095` | порт прослушивания (`0.0.0.0`) |
| `NO_CONSOLE_COLORS` | `0` (цвета включены) | `1` — отключить ANSI-цвета логгера |

Фронтенд не читает env-переменные; единственный флаг — `environment.production`
(`frontend/src/environments/`, подменяется при `ng build --prod`). URL API всегда относительные
(`/api/...`), WebSocket строится из `window.location` (`frontend/src/app/core/get-web-socket-url.ts`).

## 1.6. Внешние сервисы и интеграции

Фактических интеграций нет:

- Шрифты Roboto и Material Icons грузятся с **Google Fonts CDN** из `frontend/src/index.html`
  (внешняя зависимость от доступности CDN в браузере клиента).
- Локальные шрифты `ubuntu-condensed` лежат в `frontend/src/assets/fonts/`, но **никем не
  импортируются** (мёртвый груз, кроме `ubuntu-condensed.css`, который сам на них ссылается).
- Нет БД, очередей, внешних API, аналитики, email и т.п.

Подробнее — [09-integrations.md](09-integrations.md).

## 1.7. Что читать дальше

- Как всё устроено внутри — [02-architecture.md](02-architecture.md).
- Где что лежит — [03-project-structure.md](03-project-structure.md).
- Как запустить — [11-infrastructure-and-deployment.md](11-infrastructure-and-deployment.md).
- Что сломано/рискованно — [14-technical-debt.md](14-technical-debt.md).