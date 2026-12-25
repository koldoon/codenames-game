# Подсистема: Logecom (логирование)

Каталог: `server/src/core/logecom/`. Собственная middleware-система логирования, написанная
вместо сторонней библиотеки. Мотивация (из комментария в `logecom.ts`): abstraction от
конкретного логгера — при смене библиотеки не нужно править точки инициализации по всему
приложению; достаточно реализовать свой `LogTranslator` и подключить его в одном месте.

## Архитектура

```
Logger (по категории)                      Logecom (синглтон, конвейер)
  log/debug/info/warn/error/fatal(...)  →  translate(entry)
        │                                     │
        └── LogEntry {level, category,        ├── pipe: LogTranslator[]
             messages[], tags[], data?}       │     1. ErrorFormatter
                                              │     2. HttpFormatter
                                              │     3. ObjectFormatter
                                              │     4. ConsoleTransport
                                              └── каждый звено: translate(entry, next)
```

Каждое звено (`LogTranslator`) получает `entry` и `next`; может изменить `entry.messages`,
добавить теги, пропустить запись (не вызвать `next`) или передать дальше. Это позволяет
строить произвольные пайплайны (фильтрация, форматирование, отправка вовне, даже другой логгер).

## Файлы

| Файл | Содержимое |
|---|---|
| `logecom.ts` | синглтон `Logecom implements LogTranslator`; `Logecom.configure()` (сбрасывает pipe и возвращает инстанс), `Logecom.createLogger(category)`, `use(translator)`, `translate()` с рекурсией `getNextFunction(i)` |
| `logger.ts` | `Logger(category, logecom)`: методы `log/debug/info/warn/error/fatal` → `createRecord(level, msgs)` → `logecom.translate({...})` |
| `log_entry.ts` | интерфейс записи: `level`, `category`, `messages: any[]`, `tags: string[]`, `data?` |
| `log_level.ts` | `enum LogLevel {Fatal, Error, Warn, Info, Debug, Log}` (порядок = важность) |
| `log_translator.ts` | интерфейсы `LogTranslator.translate(entry, next)` и `NextFunction` |
| `translators/error_formatter.ts` | `Error` в messages → заменяется на цветной `stack` (или `message` + `serializeError(msg)`, если stack нет) |
| `translators/http_formatter.ts` | `HttpFormatter` + фабрика `expressLogMiddleware(requestIdResolver)`; см. ниже |
| `translators/object_formatter.ts` | объекты в messages → цветной JSON (`ClassName {...}`), подсветка цифр/слов |
| `translators/console_transport.ts` | финальная печать: `[pid] yyyy/mm/dd HH:MM:ss.l [LVL] категория сообщения` в stdout; цвета по уровню; опции `colorize`, `categoryDiffTime`, `padMessages`, `initialPadValue` |
| `translators/string_mapper.ts` | тип `StringMapper = (value: string) => string` |

## Конфигурация (в `main.ts`)

```ts
Logecom.configure()
    .use(new ErrorFormatter(config))
    .use(new HttpFormatter(config))
    .use(new ObjectFormatter(config))
    .use(new ConsoleTransport(config));
```

`config` — общий объект приложения (`colorize` из `NO_CONSOLE_COLORS`). Порядок звеньев
важен: форматтеры должны идти до транспорта; `HttpFormatter` ловит записи, где
`messages[0] instanceof IncomingMessage && messages[1] instanceof ServerResponse`.

## HttpFormatter и интеграция с запросами

- `expressLogMiddleware(req => requestContext.get(req).uid)` (монтируется в `Application`)
  создаёт запись `logger.log(req, res, requestId)` для каждого запроса.
- `HttpFormatter` (опция `responsesOnly: true` по умолчанию) печатает только ответ, после
  события `on-finished`: `[uid] METHOD URL → статус [длительность] [IP] {входные/исходные байты}`.
- `requestId` берётся из резолвера (context-uid, 4 символа) — корреляция логов внутри
  запроса; без резолвера — собственный счётчик.
- Пример из живого лога:
  `[49936] 2026-12-25 17:24:39.319 [LOG] Express [bvZe] GET /api/games/create?dict=1 → 200 [1ms] [127.0.0.1] {192B/472B}`.

## Особые случаи

- `Logecom.translate` при пустом pipe — no-op (записи теряются молча).
- `ConsoleTransport` использует библиотеку `colors` (monkey-patching String.prototype —
  побочный эффект всего процесса) и `dateformat`/`pretty-ms`.
- Уровней «trace» нет; `LogLevel.Log` — самый низкий (обычные сообщения).
- Логирование исключений из WS-обработчиков и т.п. зависит от того, кто вызывает `logger.error`
  (например, глобальные обработчики в `Application`).