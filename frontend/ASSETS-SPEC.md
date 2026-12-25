# Pixel Art Assets — спецификация и промпты для генерации

Персонажи для карточек игры в pixel-art стиле. Файлы кладутся в
**`frontend/src/assets/characters/`** — имена должны совпадать точь-в-точь
(сейчас там лежат программные плейсхолдеры, просто замени их своими).

## 1. Что генерировать (5 картинок)

| Файл | Что изображено | Когда показывается в игре |
|---|---|---|
| `card-back.png` | Герб/эмблема рубашки карточки (знак вопроса, сургучная печать и т.п.) | Карточка ещё скрыта (сторона неизвестна) |
| `agent-red.png` | Агент красной команды | Карточка раскрыта и она красная |
| `agent-blue.png` | Агент синей команды | Карточка раскрыта и она синяя |
| `agent-neutral.png` | Нейтральный гражданский | Раскрыта нейтральная карточка |
| `agent-assassin.png` | Убийца (Assassin) | Раскрыт убийца |

Важно про игровую логику: картинка стороны появляется **только когда сторона стала
известна** (капитан видит все стороны сразу, обычный игрок — при раскрытии карточки).
Поэтому в картинках не должно быть ничего, что ассоциируется со словами из словарей.

## 2. Требования к формату

- **PNG с прозрачным фоном** (альфа-канал). Если твоя модель не умеет прозрачность —
  сгенерируй на любом **однотонном** фоне (не белом!), я уберу его скриптом.
- Размер: квадрат **256×256** или **512×512** (чем крупнее, тем лучше; UI сам отмасштабирует
  с `image-rendering: pixelated`).
- Композиция: **бюст (голова + плечи)**, персонаж по центру, занимает ~75–85% кадра,
  вид спереди или трёхчетверть.
- Стиль: **pixel art 16-bit**, крупные чёткие пиксели, тёмный контур, ограниченная палитра,
  без сглаживания и плавных градиентов.
- **Без текста, букв, водяных знаков** внутри картинки.
- Все 5 персонажей — в одном стиле и освещении, как нарисованные одним автором.
- Проверка: уменьши картинку до 64×64 — цвета должны всё ещё читаться (на доске карточка
  шириной ~100–140 px, а убийца и красный агент должны различаться мгновенно).

## 3. Общий промпт (префикс для всех промптов)

```
pixel art, 16-bit video game style, chunky pixels, crisp edges, no anti-aliasing,
limited color palette, dark outline, transparent background, character portrait bust,
front view, centered, game asset, high contrast, clean silhouette
```

## 4. Negative prompt (для всех)

```
photorealistic, 3d render, digital painting, blurry, smooth gradients, anti-aliasing,
text, letters, numbers, watermark, signature, logo, multiple characters, crowd,
background scenery, complex background, crop, cut off
```

## 5. Промпты персонажей

### `agent-red.png` — агент красной команды

```
secret agent spy character, red cloak with hood, red newsboy cap, confident smirk,
heroic pose, red and dark color scheme, warm lighting
```

### `agent-blue.png` — агент синей команды

```
secret agent spy character, blue cloak with hood, blue cap, calm confident expression,
heroic pose, blue and dark color scheme, cool lighting
```

### `agent-neutral.png` — нейтральный

```
neutral civilian bystander character, gray flat cap, beige trench coat, puzzled
expression, holding a small briefcase, muted gray-brown color scheme
```

### `agent-assassin.png` — убийца

```
mysterious assassin character, black hood and shadow mask, glowing red eyes,
black cloak, holding a thin dagger, menacing silhouette, dark purple-black color scheme
```

### `card-back.png` — рубашка карточки

```
playing card back emblem, ornate vintage question mark seal, circular wax stamp frame,
parchment and gold colors, mysterious occult vibe, symmetrical decorative design
```

## 6. Параметры генерации (рекомендация)

- Для Stable Diffusion-подобных моделей: 25–35 шагов, CFG 6–8, сэмплер DPM++ 2M Karras.
- Если модель «замазывает» пиксели (делает сглаженные границы) — добавь в промпт
  `pixelated, mosaic, low resolution sprite` и сгенерируешь на 512, потом уменьши до 128–256
  с nearest-neighbor.
- Генерируй с сидом и делай 2–4 варианта на персонажа — выберешь лучший.

## 7. Плейсхолдеры и финальные ассеты

Изначально в `frontend/src/assets/characters/` лежали программные пиксельные плейсхолдеры
(сгенерированы скриптом, не моделью). Пересоздать их можно командой:

```bash
node frontend/tools/generate-placeholders.js
```

Чтобы быстро проверить тему до готовности своих картинок.

**Статус:** плейсхолдеры заменены финальными ассетами — сгенерированы локально моделью
Qwen-Image-2.1 (`mflux-generate-qwen-2.1`, MLX, 512×512 → хромakey → 256×256 PNG с
прозрачностью; пайплайн в `frontend/tools/character-gen/`). Выбранные сиды:
`agent-red` 23, `agent-blue` 32, `agent-neutral` 43, `agent-assassin` 808,
`card-back` 2222; сравнение — на стенде `frontend/tools/character-test.html`.
Чтобы быстро вернуться к плейсхолдерам — запустить скрипт выше (имена файлов те же).

## 8. Куда положить

```
frontend/src/assets/characters/
├── card-back.png
├── agent-red.png
├── agent-blue.png
├── agent-neutral.png
└── agent-assassin.png
```

Каталог `src/assets` уже подключён в `angular.json` — файлы автоматически окажутся в сборке.