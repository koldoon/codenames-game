#!/usr/bin/env node
/**
 * Генератор пиксельных плейсхолдеров для карточек Codenames.
 *
 * Создаёт 5 PNG-изображений (32x32, RGBA, прозрачный фон) в
 * frontend/src/assets/characters/ — заглушки на время генерации настоящих
 * персонажей (см. frontend/ASSETS-SPEC.md).
 *
 * Запуск:  node frontend/tools/generate-placeholders.js
 * Зависимостей нет (zlib встроен в Node).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ---------------------------------------------------------------------------
// Минимальный PNG-энкодер (8-bit RGBA)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c;
    }
    return table;
})();

function crc32(buf) {
    let c = -1;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
}

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePNG(width, height, rgba) {
    const signature = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;  // bit depth
    ihdr[9] = 6;  // color type: RGBA
    // 10-12: compression/filter/interlace = 0

    // scanlines: filter byte 0 + RGBA на пиксель
    const raw = Buffer.alloc(height * (1 + width * 4));
    for (let y = 0; y < height; y++) {
        raw[y * (1 + width * 4)] = 0;
        rgba.copy(raw, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4);
    }
    const idat = zlib.deflateSync(raw, { level: 9 });

    return Buffer.concat([
        signature,
        chunk('IHDR', ihdr),
        chunk('IDAT', idat),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

// ---------------------------------------------------------------------------
// Пиксельный холст
// ---------------------------------------------------------------------------

class PixCanvas {
    constructor(size) {
        this.size = size;
        // [r,g,b,a] или null (прозрачно)
        this.px = Array.from({ length: size }, () => Array(size).fill(null));
    }

    set(x, y, color) {
        if (x >= 0 && x < this.size && y >= 0 && y < this.size) this.px[y][x] = color;
    }

    rect(x, y, w, h, color) {
        for (let dy = 0; dy < h; dy++)
            for (let dx = 0; dx < w; dx++)
                this.set(x + dx, y + dy, color);
    }

    circle(cx, cy, r, color) {
        for (let y = 0; y < this.size; y++) {
            for (let x = 0; x < this.size; x++) {
                const dx = x - cx, dy = y - cy;
                if (dx * dx + dy * dy <= r * r) this.set(x, y, color);
            }
        }
    }

    /** Тёмный контур: прозрачный пиксель рядом с цветным -> контурный */
    outline(color) {
        const additions = [];
        for (let y = 0; y < this.size; y++) {
            for (let x = 0; x < this.size; x++) {
                if (this.px[y][x] !== null) continue;
                const near = [
                    this.px[y - 1] && this.px[y - 1][x],
                    this.px[y + 1] && this.px[y + 1][x],
                    this.px[y][x - 1],
                    this.px[y][x + 1],
                ].some(v => v != null);
                if (near) additions.push([x, y]);
            }
        }
        for (const [x, y] of additions) this.set(x, y, color);
    }

    toRGBA() {
        const buf = Buffer.alloc(this.size * this.size * 4);
        for (let y = 0; y < this.size; y++) {
            for (let x = 0; x < this.size; x++) {
                const c = this.px[y][x] || [0, 0, 0, 0];
                const i = (y * this.size + x) * 4;
                buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2]; buf[i + 3] = c[3] ?? 255;
            }
        }
        return buf;
    }
}

const hex = (h) => [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
    255,
];

// ---------------------------------------------------------------------------
// Спрайты
// ---------------------------------------------------------------------------

const OUTLINE = hex('#14121f');

/** Капюшонный агент: капюшон + лицо + плечи. color — цвет команды. */
function drawAgent(mainColor, shadeColor, faceColor, eyeColor) {
    const c = new PixCanvas(32);
    const main = hex(mainColor), shade = hex(shadeColor), face = hex(faceColor);

    // плечи/плащ (низ)
    c.rect(4, 24, 24, 8, main);
    c.rect(4, 24, 24, 2, shade);
    c.rect(2, 27, 28, 5, main);
    // капюшон (голова)
    c.circle(16, 13, 9, main);
    // лицо в прорези капюшона
    c.circle(16, 14, 5.5, face);
    // тень капюшона надо лицом
    c.rect(11, 9, 10, 2, shade);
    // глаза
    c.set(13, 14, eyeColor); c.set(14, 14, eyeColor);
    c.set(18, 14, eyeColor); c.set(19, 14, eyeColor);
    c.outline(OUTLINE);
    return c;
}

/** Нейтрал: гражданлицкий в кепке, без капюшона. */
function drawNeutral() {
    const c = new PixCanvas(32);
    const coat = hex('#8d8577'), coatDark = hex('#6b6459'), face = hex('#e8b98a');

    // плечи/пальто
    c.rect(5, 24, 22, 8, coat);
    c.rect(5, 24, 22, 2, coatDark);
    c.rect(3, 27, 26, 5, coat);
    // голова
    c.circle(16, 14, 7, face);
    // кепка (плоская, сверху)
    c.rect(8, 6, 16, 3, coatDark);
    c.rect(6, 8, 20, 2, coatDark);
    // глаза
    c.set(13, 14, hex('#3a3630')); c.set(18, 14, hex('#3a3630'));
    c.outline(OUTLINE);
    return c;
}

/** Убийца: чёрный капюшон, красные глаза, кинжал. */
function drawAssassin() {
    const c = drawAgent('#241f33', '#151122', '#0d0b16', hex('#ff2d2d'));
    // кинжал справа
    c.rect(27, 20, 2, 8, hex('#9aa0b4'));
    c.set(27, 19, hex('#c7ccd9')); c.set(28, 19, hex('#c7ccd9'));
    // красное свечение глаз уже в drawAgent
    return c;
}

/** Рубашка карточки: пергаментный круг + знак вопроса. */
function drawCardBack() {
    const c = new PixCanvas(32);
    const parchment = hex('#d9c7a0'), parchmentDark = hex('#b8a37e'), ink = hex('#4a3b28');

    c.circle(16, 16, 13, parchment);
    c.circle(16, 16, 11, parchmentDark);
    c.circle(16, 16, 9, parchment);

    // знак вопроса 5x7, масштаб x3, по центру
    const q = [
        '.###.',
        '#...#',
        '....#',
        '..##.',
        '..#..',
        '.....',
        '..#..',
    ];
    const ox = 16 - Math.floor(5 * 3 / 2), oy = 16 - Math.floor(7 * 3 / 2);
    for (let row = 0; row < q.length; row++) {
        for (let col = 0; col < q[row].length; col++) {
            if (q[row][col] === '#') c.rect(ox + col * 3, oy + row * 3, 3, 3, ink);
        }
    }
    c.outline(OUTLINE);
    return c;
}

// ---------------------------------------------------------------------------
// Запись файлов
// ---------------------------------------------------------------------------

const outDir = path.join(__dirname, '..', 'src', 'assets', 'characters');
fs.mkdirSync(outDir, { recursive: true });

const sprites = {
    'card-back.png': drawCardBack(),
    'agent-red.png': drawAgent('#c94040', '#8e2a2a', '#f0c090', hex('#20202a')),
    'agent-blue.png': drawAgent('#4a72c9', '#2f4d8e', '#f0c090', hex('#20202a')),
    'agent-neutral.png': drawNeutral(),
    'agent-assassin.png': drawAssassin(),
};

for (const [name, canvas] of Object.entries(sprites)) {
    const file = path.join(outDir, name);
    fs.writeFileSync(file, encodePNG(canvas.size, canvas.size, canvas.toRGBA()));
    console.log('written', file, `(${canvas.size}x${canvas.size})`);
}
console.log('Done. Плейсхолдеры готовы — замени их своими из ASSETS-SPEC.md');