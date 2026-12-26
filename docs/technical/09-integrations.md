# 09. Интеграции и внешние зависимости

Фактических интеграций с внешними сервисами в проекте нет. Ниже — полный перечень того,
что связывает систему с внешним миром.

## 9.1. Внешние HTTP-ресурсы (браузер → CDN)

**Внешних зависимостей больше нет.** Изначально `frontend/src/index.html` грузил шрифт Roboto
и иконки Material Icons с Google Fonts CDN; после pixel-art редизайна (2026-12):

- шрифты **Press Start 2P** и **Play** (обе с полной кириллицей, лицензия OFL) хостятся
  локально: `frontend/src/assets/fonts/pixel/*.woff2`, подключены через `@font-face`
  в `styles.scss`;
- иконки Material Icons не используются: единственные две иконки заменены на пиксельные
  inline-SVG (`page-error`, кнопка справки на доске);
- ссылки на `fonts.googleapis.com` удалены из `index.html`.

Следствие: интерфейс полностью автономен — офлайн-развёртывание работает без внешних CDN.

## 9.2. Локальные, но неиспользуемые ассеты

`frontend/src/assets/fonts/ubuntu-condensed*.{eot,svg,ttf,woff,woff2,css}` — комплект шрифта
Ubuntu Condensed с `@font-face` в `ubuntu-condensed.css`. **Ни один SCSS/TS-файл его не
импортирует** (проверено поиском) — мёртвый груз в бандле (каталог `assets` копируется
в `dist/frontend` как есть). Вероятно, остаток более ранней версии оформления.

## 9.3. Зависимости npm-пакетов (постройка → реестр)

При `npm install` тянутся публичные пакеты из npm (см. версии в [01-overview.md](01-overview.md)).
Значимые для рантайма сервера: `express`, `socket.io`, `helmet`, `compression`,
`http-errors`, `js-yaml`, `colors`, `dateformat`, `bytes`, `pretty-ms`, `on-finished`,
`shuffle-array`, `rxjs`. На клиенте: Angular 9 + Material 9 + `zone.js` + `rxjs` + `tslib` +
`socket.io-client-app` (алиас `socket.io-client`, pin 4.5.4).

Пакет `gsap` (frontend) объявлен, но не импортируется — при `npm install` ставится зря.

`copy-node-modules` (server, dev) — утилита сборки, копирующая `node_modules` в `dist/server`;
именно поэтому Docker-образ можно делать «тонким» (только `dist/`).

## 9.4. Развёртывание (внешняя инфраструктура)

Фактические сведения о проде (источник: информация владельца проекта, 2026-12;
подробности и открытые вопросы — [11 §11.10](11-infrastructure-and-deployment.md)):

- Сервис работает **в Docker на хосте `shark`** (`192.168.42.2`) в локальной сети; перед
  контейнером — **nginx 1.18.0 (Ubuntu)**, конфиг `/etc/nginx/sites-enabled/codenames.koldoon.ru`
  (подтверждено осмотром хоста 2026-12-25; в репозитории конфиг отсутствует).
- Домен `codenames.koldoon.ru` → публичный IP `91.122.45.130` (проброс наружу). **Из локальной
  сети домен недоступен** (на роутере нет hairpin DNAT, соединения сбрасываются); сервис
  напрямую доступен по `http://192.168.42.2:8095` и через nginx на `:80`.
- На бою развёрнут образ `codenames:latest` (сборка 2020-08-21) с версией **`39cc483-42`**,
  исходники которой отсутствуют в репозитории и на GitHub — см.
  [11 §11.10](11-infrastructure-and-deployment.md) и [14-technical-debt.md A6](14-technical-debt.md).
- Docker-образы в репозитории строятся на базе `node:12` / `mhart/alpine-node:slim-12`
  (устаревшие; см. [11-infrastructure-and-deployment.md](11-infrastructure-and-deployment.md) и
  [14-technical-debt.md](14-technical-debt.md)).

## 9.5. Интеграции, которых нет (явно)

- Нет БД (ни SQL, ни NoSQL) — см. [07-data-model.md](07-data-model.md).
- Нет очередей сообщений, cron-шедулеров, email/SMS/push.
- Нет аналитики, Sentry, внешних лог-агрегаторов (лог только в stdout контейнера).
- Нет CI/CD-пайплайна в репозитории (ни `.github/workflows`, ни `.gitlab-ci.yml`).
- Нет webhook'ов и внешних API-ключей.
- Нет CDN-зависимостей в рантайме (шрифты self-hosted, см. §9.1).

Единственная «интеграционная точка» для мониторинга — `GET /api/stat/info`
(число WS-клиентов, счётчик игр, uptime, версия).