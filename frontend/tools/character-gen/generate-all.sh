#!/bin/bash
# Пакетная генерация персонажей для Codenames через mflux (Qwen-Image-2.1, MLX).
# Промпты: общий пиксель-префикс + описание из frontend/ASSETS-SPEC.md;
# магента-фон — под хромakey (key.sh снимает фон и режет до 256×256).
# Один вызов CLI на персонажа: модель грузится один раз, --seed принимает список.
# Перезапуск: bash generate-all.sh (готовые файлы перезаписываются — снесите raw/, если нужно)
set -u
cd "$(dirname "$0")"
mkdir -p raw

PREFIX="pixel art, 16-bit video game style, chunky pixels, crisp edges, no anti-aliasing, limited color palette, dark outline, character portrait bust, front view, centered, game asset, high contrast, clean silhouette, no shadow, no ground plane, plain flat solid bright magenta chroma-key background"
PREFIX_EMBLEM="pixel art, 16-bit video game style, chunky pixels, crisp edges, no anti-aliasing, limited color palette, dark outline, centered emblem, game asset, high contrast, clean silhouette, no shadow, plain flat solid bright magenta chroma-key background"
NEG="photorealistic, 3d render, digital painting, blurry, smooth gradients, anti-aliasing, text, letters, numbers, watermark, signature, logo, multiple characters, crowd, background scenery, complex background, crop, cut off, drop shadow, ground shadow"

# старый пробник agent-red_42 с тенью — перегенерируем с «no shadow»
rm -f raw/agent-red_42.png

run() { # run <output-prefix> <prefix> <seeds csv> <description>
    local out="$1" pfx="$2" seeds="$3" desc="$4"
    echo "=== $out (seeds: $seeds) ==="
    mflux-generate-qwen-2.1 -q 8 --width 512 --height 512 --steps 40 \
        --seed $seeds \
        --prompt "${pfx} ${desc}" \
        --negative-prompt "$NEG" \
        --output "raw/${out}_{seed}.png" 2>&1 | tail -2
}

run agent-red "$PREFIX" "42 7 13" \
    "secret agent spy character, red cloak with hood, red newsboy cap, confident smirk, heroic pose, red and dark color scheme, warm lighting"

run agent-blue "$PREFIX" "101 202 303" \
    "secret agent spy character, blue cloak with hood, blue cap, calm confident expression, heroic pose, blue and dark color scheme, cool lighting"

run agent-neutral "$PREFIX" "404 505 606" \
    "neutral civilian bystander character, gray flat cap, beige trench coat, puzzled expression, holding a small briefcase, muted gray-brown color scheme"

run agent-assassin "$PREFIX" "707 808 909" \
    "mysterious assassin character, black hood and shadow mask, glowing red eyes, black cloak, holding a thin dagger, menacing silhouette, dark purple-black color scheme"

run card-back "$PREFIX_EMBLEM" "1111 2222 3333" \
    "playing card back emblem, ornate vintage question mark seal, circular wax stamp frame, parchment and gold colors, mysterious occult vibe, symmetrical decorative design"

echo "=== ALL DONE ==="
ls raw/ | sort