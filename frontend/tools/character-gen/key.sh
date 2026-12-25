#!/bin/bash
# Хромakey фона + даунскейл до 256×256 для сгенерированных персонажей.
#   сырой PNG (512×512, однотонный фон)  ->  keyed/<name>.png (256×256, прозрачный)
# Использование: bash key.sh [fuzz%]   (по умолчанию 20)
# Пайплайн (фон у модели не всегда ровно #FF00FF — то тёмно-маджента, то лиловый,
# поэтому цвет ключа НЕ захардкожен, а снимается с угла кадра):
#   1) floodfill с 4 углов (fuzz N%): снимает СВЯЗНЫЙ с краями фон, не трогая
#      внутренние детали, даже если их цвет близок к фону (свисток/печать);
#   2) глобальный -transparent <цвет угла> (fuzz N%): добивает замкнутые
#      «карманы» фона (между рукой и телом) и плавающие вкрапления;
#   3) эрозия альфа-канала на 1px: снимает окантовку из смешанных пикселей;
#   4) -filter point -resize 256: nearest-neighbor, пиксель-арт не мылится.
set -eu
cd "$(dirname "$0")"
FUZZ="${1:-20}"
mkdir -p keyed

shopt -s nullglob
for f in raw/*.png; do
    base="$(basename "$f")"
    echo "key $base (fuzz ${FUZZ}%)"
    corner="$(magick "$f" -format '%[pixel:p{2,2}]' info:)"
    magick "$f" \
        -fuzz "${FUZZ}%" -fill none \
        -draw "color 2,2 floodfill" -draw "color 509,2 floodfill" \
        -draw "color 2,509 floodfill" -draw "color 509,509 floodfill" \
        -fuzz "${FUZZ}%" -transparent "$corner" \
        -channel A -morphology Erode Diamond:1 +channel \
        -filter point -resize 256x256 \
        "keyed/$base"
done
echo "=== DONE ==="
ls keyed/ | wc -l