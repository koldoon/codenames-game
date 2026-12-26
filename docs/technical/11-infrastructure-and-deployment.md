# 11. Инфраструктура и развёртывание

## 11.1. Окружения

Фактически поддерживаются два значения `NODE_ENV` (`server/src/config.ts`):

| Окружение | Как включается | Отличия |
|---|---|---|
| `development` (default) | `NODE_ENV` не задан | ошибки в ответах содержат `stack`; лог цветной по умолчанию |
| `production` | `NODE_ENV=production` | `delete err.stack` в `ErrorsController`; лог «Application started in PRODUCTION mode» |

Отдельного test/staging-окружения в коде нет. Docker-образы всегда стартуют без `NODE_ENV`
(т.е. как `development`) — ⚠ в проде, судя по README, переменная выставляется оператором;
в `docker-compose.yaml` заданы только `NO_CONSOLE_COLORS=1` и `CODENAMES_HTTP_PORT=8095`
(без `NODE_ENV=production` — т.е. даже compose-развёртывание отдаёт stack-трейсы).

## 11.2. Переменные окружения

| Переменная | Default | Где читается | Эффект |
|---|---|---|---|
| `NODE_ENV` | `development` | `config.ts` | формат ошибок, сообщение старта |
| `CODENAMES_HTTP_PORT` | `8095` | `config.ts` | порт HTTP (Express + socket.io, `0.0.0.0`) |
| `NO_CONSOLE_COLORS` | `0` | `config.ts` | `1` — отключить ANSI-цвета |

Прочего в коде нет (проверено поиском `process.env`). Фронтенд env не читает.

## 11.3. Сборка

```bash
npm install        # корневой скрипт: cd server && npm install && cd ../frontend && npm install
npm run build      # server: rimraf dist/{server,data} → tsc → copy-node-modules → cp data → version
                   # frontend: ng build --prod → dist/frontend
```

Результат — самодостаточный `dist/`:

```
dist/
├── server/          # JS + node_modules + version (git commit)
├── frontend/        # AOT-бандл Angular (outputPath: ../dist/frontend)
└── data/            # YAML-словари (+ rooms.json в рантайме)
```

Требования к Node для сборки:

- сервер: TypeScript 5.2 собирается чем угодно от Node 16+; **прод-рантайм — Node 26
  «Lithium»** (`node:26-alpine`, `server/package.json` `engines: >=26`);
  **проверено запуском на Node 26.15.1**: 46 юнит-тестов, 22/22 smoke-протокола
  (host + docker-образ), SIGTERM-персистентность, graceful `docker stop`;
- Angular 9 (webpack 4): на Node ≥ 17 сборка без обхода падает с
  `error:0308010C:digital envelope routines::unsupported` (OpenSSL 3, md4).
  **Проверено на Node 24 и Node 26** (2026-12-27): сборка успешна с
  `NODE_OPTIONS=--openssl-legacy-provider npx ng build --prod`.

## 11.4. Запуск

### Локально, из исходников (проверено)

```bash
git clone <repo> && cd codenames-game
npm install
npm run build
npm start                      # env NODE_ENV=production node ./dist/server/main.js
# → http://localhost:8095/
```

### Dev-режим (сервер + горячая перезагрузка Angular)

`frontend/proxy.conf.json` проксирует `/api/*` → `http://127.0.0.1:4000` и
`/socket.io/*` (websocket + polling) → `http://127.0.0.1:4000`. Значит, сервер в dev-режиме нужно поднять на порту 4000:

```bash
# терминал 1 — сервер на 4000
cd server && npm install
CODENAMES_HTTP_PORT=4000 NODE_ENV=development npm run build && npm start
# (или node ../dist/server/main.js; hot-reload у сервера нет — только перезапуск)

# терминал 2 — Angular dev-server
cd frontend && npm install
npm start                      # ng serve --proxy-config ./proxy.conf.json → http://localhost:4200
```

⚠ Порт 4000 в `proxy.conf.json` — единственное упоминание; в README не задокументирован.

### Docker (рабочий путь — staged)

```bash
docker build . -f dockerfile.staged -t codenames-game
docker run -p 8095:8095 codenames-game
# с сохранением игр между перезапусками:
docker run -p 8095:8095 -v $(pwd)/data-volume:/svc/codenames/data codenames-game
```

`dockerfile.staged` — multi-stage: builder (`node:26-alpine` +
`NODE_OPTIONS=--openssl-legacy-provider`, npm install в обоих проектах,
`npm run build`) → рантайм (`node:26-alpine`, копируется только `dist/`,
`VOLUME /svc/codenames/data`, `ENTRYPOINT node ./server/main.js`, `EXPOSE 8095`).
⚠ В живом флоу выкладки не используется; staged-сборка внутри Docker не верифицировалась.

### Docker (проблемные пути — задокументировано как есть)

1. **`dockerfile`** (корневой): рассчитан на контекст `dist/` (comment «context should be
   "dist"», `ADD . /svc/codenames/`). Но скрипт `npm run docker` = `docker build -t
   codenames-game dist` ищет `dist/Dockerfile`, которого нет → команда падает.
   Рабочая ручная форма: `npm run build && docker build -f dockerfile -t codenames-game dist`.
2. **`docker-compose.yaml`**: `context: .` + `dockerfile: dockerfile` → `ADD .` копирует
   исходники, а `ENTRYPOINT node ./server/main.js` ищет `server/main.js`, которого в
   исходниках нет (только `server/src/`) → контейнер не стартует. Файл в текущем виде
   нерабочий (исторически: коммиты `1e45f42`, `e5fa179`, `441e350` переставляли Dockerfile'ы).
3. `npm run build-docker` = `npm run build && npm run docker` — наследует проблему (1).

В README при этом обещается «Result image will be tagged as `codenames-game:latest`» —
скрипт ставит тег `codenames-game` (что то же самое по умолчанию), но сам скрипт сломан.

## 11.5. Миграции БД

Не применимо (БД нет). Единственная «схема» — формат `rooms.json`, меняющийся вместе с кодом;
механизма миграции/версионирования нет (см. [07-data-model.md §7.7](07-data-model.md)).
Устаревший `games.json` (формат цепочки игр) новая версия при старте удаляет.

## 11.6. Логирование и мониторинг

- Лог — только **stdout** процесса (в Docker — логи контейнера). Формат: 
  `[pid] дата/время [LEVEL] категория сообщение` (см. [modules/logecom.md](modules/logecom.md)).
- Каждый HTTP-запрос/ответ логируется с request-uid, статусом, длительностью, байтами, IP.
- Мониторинга (метрик, алертов, APM) нет; `GET /api/stat/info` — ручной индикатор
  (клиенты, игры, uptime, версия).
- Ротация логов — на усмотрение рантайма (docker log driver / pm2, если бы использовался).

## 11.7. Обработка сбоев

- `unhandledRejection` / `uncaughtException` — логируются, процесс **продолжает** работу
  (рискованно: возможно продолжение в неопределённом состоянии).
- Падение в момент записи `rooms.json` может повредить файл; чтение при старте защищено
  try/catch (сервер стартует, но без восстановленных комнат).
- Перезапуска на месте (restart-on-crash) в репозитории нет; pm2 в зависимостях, но
  не настроен. В проде, видимо, используется внешний супервизор (не виден из кода).
- Клиенты переживают кратковременные обрывы сами (socket.io reconnect, retry 2 c);
  встроенный heartbeat (pingInterval 25 c / pingTimeout 20 c) держит соединения за nginx.

## 11.8. Backup и recovery

- Backup: только `dist/data/rooms.json` при graceful-остановке (SIGINT/SIGTERM).
  Автоматического периодического снапшота нет.
- Recovery: автоматический при старте (`InMemoryRoomStore.loadAll`), если файл цел.
- В Docker `VOLUME /svc/codenames/data` — каталог данных выносится в том (в
  `docker-compose.yaml` маппинг тома закомментирован).
- `SIGKILL`/power loss → состояние комнат теряется (не более часа).

## 11.9. Зависимости от сторонних сервисов

См. [09-integrations.md](09-integrations.md): nginx (прод, внешний), npm-реестр (установка).
Раньше была ещё зависимость от Google Fonts CDN — устранена pixel-art редизайном
(шрифты self-hosted в `src/assets/fonts/pixel/`). Всё остальное — внутри процесса.

## 11.10. Фактическое прод-развёртывание (хост `shark`)

Раздел заполнен по результатам **живой проверки 2026-12-25**: SSH на хост `shark`,
`docker inspect`, опрос API работающего сервиса, осмотр кода внутри контейнера.
Первоначальные сведения — от владельца проекта.

### Хост и контейнер

- **Хост `shark`** = `192.168.42.2` (локальная сеть), Ubuntu (ядро 5.15), hostname `shark`.
  Мульти-purpose сервер: параллельно крутятся контейнеры `fc-minio`, `mongo`, `redis`, `nats`,
  `adminer`, `php-redis-admin`, `node-explorer` и др. (контейнер `mongo` codenames **не
  использует** — см. раздел про версию ниже).
- **Контейнер `codenames`**: образ `codenames:latest` (ID `5f6efad234aa`, создан
  **2020-08-21**, ~61 МБ), запущен **2026-10-27** (на момент проверки — аптайм ~59 суток).
- `NetworkMode: host` — приложение слушает `0.0.0.0:8095` напрямую на хосте (поэтому
  `PortBindings` пусты). `RestartPolicy: always`.
- Переменные окружения контейнера: `NODE_ENV=production`, `CODENAMES_HTTP_PORT=8095`,
  `NO_CONSOLE_COLORS=0`, `MONGO_CONNECTION_STRING=mongodb://localhost/codenames`,
  `BUILD_NUMBER=42`.
- Entrypoint: `/bin/sh -c "node main.js"` — **отличается** от Dockerfile'ов репозитория
  (там `node ./server/main.js` из `/svc/codenames`).
- `/svc/codenames/data` примонтирован **анонимным Docker-томом**
  (`b5e7e979e31e...`, driver local): `games.json` переживает пересоздание контейнера, но том
  никем не именован и будет уничтожен при `docker volume prune` / удалении осиротевших томов.

### Реверс-прокси и доступность

- На хосте установлен **nginx 1.18.0 (Ubuntu)**; конфиг сайта:
  `/etc/nginx/sites-enabled/codenames.koldoon.ru` (в репозитории отсутствует).
- Порты хоста: `80` и `443` (TLS) проксируют на приложение; `8095` открыт напрямую.
- Домен `codenames.koldoon.ru` резолвится в публичный IP `91.122.45.130` (проброс наружу).
- **Из локальной сети домен недоступен**: на роутере не настроен hairpin DNAT, TCP-соединения
  к `91.122.45.130:80/443` сбрасываются. Прямой доступ из LAN работает:
  `http://192.168.42.2:8095/api/stat/info` и через nginx `http://192.168.42.2/` (оба возвращают JSON).

### Версия: `39cc483-42` — источник утерян, но отличия от master описаны ⚠

- `GET /api/stat/info` на бою возвращает **`version: "39cc483-42"`**.
- Файл `/svc/codenames/server/version` внутри контейнера содержит `39cc483`; суффикс `-42` —
  это `BUILD_NUMBER` из окружения: в развёрнутом коде `Application` собирает версию как
  `<содержимое файла> + '-' + config.buildNumber` (в master такой логики нет).
- **Коммит `39cc483` утерян полностью**: нет в локальной истории, нет среди ref'ов GitHub
  (`git ls-remote`), GitHub API отвечает `422 No commit found for SHA` (объект удалён сборщиком
  мусора после перезаписи истории). Source maps в контейнере **без `sourcesContent`** (только
  пути и mappings), `.ts`-файлов в контейнере нет — только скомпилированные `.js` и `.d.ts`.
- Образ создан **2020-08-21**, т.е. позже последнего коммита master (`441e350`, 2020-06-12).
- **Ближайший доступный источник — ветка `origin/mongodb-support`** (tip `45599d6` от
  2020-07-22). Файловое сравнение с контейнером: **66 файлов совпадают**; в развёрнутой сборке
  дополнительно присутствуют `core/logecom/global_errors_logger`, а файлы `game_status` и
  `player_type` перенесены из `api/` в `model/`.
- В образе присутствует код mongo-линии (`rooms_service`, `storage_service`, `rooms_controller`,
  `room_model`, `storage/room`, `dictionary_config`, драйвер `mongodb` в node_modules, env
  `MONGO_CONNECTION_STRING`), **но он инертен**:
  - в `application.js` не регистрируются ни `RoomsController`, ни `StorageService` — игра
    работает только на `GamesService` (+ вынесенный `DictionariesService`), в памяти;
  - живых соединений с портом 27017 нет (проверка `/proc/net/tcp` контейнера);
  - по словам владельца, MongoDB была только в планах, игра всегда работала без БД.
  → Поведение прода соответствует описанной в документации in-memory схеме; API-поверхность
  прода = поверхности master (маршрутов `/api/rooms*` на бою нет).
- **Контракты API идентичны master** (сверка `.d.ts` в контейнере): enum'ы `Side`,
  `PlayerType`, `GameEventKind` — те же значения; форма `GamesService` та же, с исключениями
  внедрения `DictionariesService` в конструктор и импорта `GameStatus`/`PlayerType` из `model/`.
- Известные прочие отличия: сборка версии с `BUILD_NUMBER`; формат даты в консольном логе
  `yyyy-mm-dd` (в master — `yyyy/mm/dd`; видно по логам контейнера). Контентные отличия внутри
  66 совпадающих файлов не квантифицированы, хотя ключевые контракты совпадают.

**Вывод:** точный исходник прод-сборки (`39cc483`) невосстановим из репозиториев. Практическая
реконструкция: ветка `origin/mongodb-support` + перечисленные отличия либо чтение скомпилированного
кода контейнера (`.js` + полные `.d.ts`). Фактическое поведение прода при этом совпадает с
мастер-документацией (in-memory игра, тот же API).

### Что из этого следует

1. **Прод нельзя воспроизвести точно из исходников** (риск A6): пересборка из master теряет
   малые отличия (`BUILD_NUMBER`, `global_errors_logger`, переносы файлов, формат консоли),
   рантайм-функциональность (in-memory игра) при этом сохраняется. Перед обновлением прода
   имеет смысл извлечь из контейнера `.js`/`.d.ts` и зафиксировать отличия от
   `mongodb-support` (см. [COMPLETENESS.md](COMPLETENESS.md), п.9 рекомендаций).
2. **Анонимный том данных** → заменить на именованный том или bind mount
   (`-v codenames-data:/svc/codenames/data`), иначе состояние игр можно потерять одной
   командой очистки томов.
3. Graceful-остановка на бою работает как задумано: `NODE_ENV=production` выставляет Docker,
   при `docker stop` SIGTERM доставляется процессу node (dash в `sh -c` с одной командой
   exec'ит её — в логах контейнера PID `[1]`), `storeGames()` пишет снимок в том.
4. **Добавление словарей на прод** по-прежнему требует пересборки образа (`dist/data`
   запечён в образ), кроме случаев, когда каталог данных смонтирован извне.
5. Логи — stdout контейнера (`docker logs codenames`), с ANSI-цветами (`NO_CONSOLE_COLORS=0`).
   Наблюдение: внешний IP `199.247.18.231` ежеминутно опрашивает `/api/stat/info` (похоже на
   uptime-мониторинг владельца); также фоны `/robots.txt` от Googlebot.

### Снимок состояния прода на момент проверки (2026-12-25)

```json
{ "clientsConnected": 2, "totalGamesPlayed": 163, "upTime": "59d 6h 4m 42s", "version": "39cc483-42" }
```

### Релиз 2026-12-26: прод переведён на сборку из master

Прод-контейнер пересоздан из образа, собранного из коммита `7ef91f6` (ветка master,
запушена в origin). Фактическая процедура выкладки:

1. **Сборка артефактов локально**: `npm run build` (server: tsc +
   `copy-node-modules` → `dist/server/node_modules`; frontend: `ng build --prod` —
   на Node ≥ 17 с `NODE_OPTIONS=--openssl-legacy-provider`).
   `dist/` самодостаточен (≈26 МБ), поэтому образ собирается простым root-`dockerfile`
   с контекстом `dist/`: `docker build -f dockerfile -t codenames:latest dist`
   (базовый образ — `node:26-alpine`).
   ⚠ `dockerfile.staged` исторически нерабочий (старый builder `node:12` не парсил
   TypeScript 5.2); builder/runtime подняты до `node:26-alpine`, но staged-сборка
   не верифицировалась — живой флоу: локальная сборка + `dockerfile`.
2. **Бэкапы перед пересозданием**: старый образ etiqued как `codenames:backup-20200821`
   (`5f6efad234aa`); data-каталог старого контейнера снят в `/tmp/codenames-old-data`
   на shark (4 словаря + `games.json`).
3. **Анонимный том заменён именованным** `codenames-data` (закрывает рекомендацию выше):
   том инициализирован содержимым образа и дополнен старыми `games.json` +
   `4-english.yaml` через одноразовый контейнер до старта основного.
4. **Контейнер**: `docker run -d --name codenames --network host --restart always
   -e NODE_ENV=production -e CODENAMES_HTTP_PORT=8095 -e NO_CONSOLE_COLORS=0
   -e BUILD_NUMBER=43 -v codenames-data:/svc/codenames/data codenames:latest`
   (entrypoint образа — `node ./server/main.js` из `/svc/codenames`; `BUILD_NUMBER`
   в коде master не используется, оставлен для совместимости окружения).
5. **Проверки**: `/api/stat/info` → `version: "7ef91f6"`; лог — «games.json: Restored
   2 game(s)», словари (4 yaml) загружены из тома; index и ассеты персонажей — HTTP 200;
   через nginx по HTTPS с SNI `codenames.koldoon.ru` — 200 и та же версия.
   Smoke-тест образа (протокол + персистентность) — до выкладки. 2026-12-27 проверено
   на Node 26: host-запуск и образ `node:26-alpine` (22/22 проверки, graceful
   `docker stop` ≈0.16 с с записью `rooms.json`, восстановление комнат после рестарта).
6. **Откат** при необходимости: `docker stop codenames && docker rm codenames` (без `-v`,
   том сохраняется), затем запуск `codenames:backup-20200821` с тем же env и
   `-v codenames-data:/svc/codenames/data`; крайний случай — файлы из
   `/tmp/codenames-old-data` на shark.

Отличия новой прод-сборки от старой (`39cc483-42`): убран инертный mongo-код (его и в
старом образе не было в активном пути), версия в `/api/stat/info` теперь равна git-хэшу
без суффикса `-BUILD_NUMBER`, добавлен пиксель-редизайн фронтенда и адаптив.