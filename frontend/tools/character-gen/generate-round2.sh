#!/bin/bash
# Раунд 2: red/blue/neutral в едином тёмно-фэнтезийном средневековом стиле
# (как принятый убийца 808): бюст строго анфас, рваный край снизу.
# Промпты согласованы с фидбеком пользователя 2026-12-26.
set -u
cd "$(dirname "$0")"
mkdir -p raw

PREFIX="pixel art, 16-bit video game style, chunky pixels, crisp edges, no anti-aliasing, limited color palette, dark outline, dark fantasy medieval RPG character sprite, bust portrait, strictly front view, facing the viewer directly, symmetrical shoulders, body cut off at the chest with a torn ragged jagged bottom edge, game asset, high contrast, clean silhouette, no shadow, no ground plane, plain flat solid bright magenta chroma-key background"
NEG="photorealistic, 3d render, digital painting, blurry, smooth gradients, anti-aliasing, side view, profile view, three-quarter view, back view, turned head, modern clothing, baseball cap, newsboy cap, suit, tie, glasses, text, letters, numbers, watermark, signature, logo, multiple characters, crowd, background scenery, complex background, crop, cut off, drop shadow, ground shadow"

run() { # run <output-prefix> <seeds csv> <description>
    local out="$1" seeds="$2" desc="$3"
    echo "=== $out (seeds: $seeds) ==="
    mflux-generate-qwen-2.1 -q 8 --width 512 --height 512 --steps 40 \
        --seed $seeds \
        --prompt "${PREFIX} ${desc}" \
        --negative-prompt "$NEG" \
        --output "raw/${out}_{seed}.png" 2>&1 | tail -2
    # mflux дублирует сид в имени файла (raw/agent-red_21_seed_21.png) — срезаем хвост _seed_N
    for f in raw/${out}_*_seed_*.png; do
        [ -e "$f" ] || continue
        dir="$(dirname "$f")"; base="$(basename "$f")"
        mv "$f" "$dir/$(echo "$base" | sed -E 's/_seed_[0-9]+([.]png)$/\1/')"
    done
}

run agent-red "21 22 23" \
    "red team spy agent, crimson hooded rogue, hood up, sly confident smirk visible, red cloak with leather straps and brass buckles, crimson and dark brown color scheme, warm torchlight glow on the face"

run agent-blue "31 32 33" \
    "blue team spy agent, azure hooded traveler, hood up, calm confident face visible, blue cloak with cloth wraps and iron buckles, azure and dark slate color scheme, cool moonlight glow on the face"

run agent-neutral "41 42 43" \
    "neutral civilian villager, hood down, plain puzzled face fully visible, gray wool flat cap, beige coarse tunic with simple leather vest, muted gray-beige color scheme, soft neutral daylight"

echo "=== ROUND2 DONE ==="
ls raw/ | grep -E "_(21|22|23|31|32|33|41|42|43)\.png" | sort