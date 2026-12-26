import { Side } from '../src/model/agent_side';
import { GameEventKind, GameFinished } from '../src/model/game_log_item';
import { GameMove } from '../src/model/game_move';
import { GameModel } from '../src/model/game_model';
import { mockMathRandomQueue } from './helpers/random';

const WORDS = Array.from({ length: 25 }, (_, i) => `word${i}`);

/**
 * Новая инициализированная игра. init() мутирует переданный массив
 * (pop) — передаём копию.
 */
function newGame(): GameModel {
    const game = new GameModel();
    game.init([...WORDS]);
    return game;
}

function sideCount(game: GameModel, side: Side): number {
    return game.board.filter(card => card.side === side).length;
}

describe('GameModel.init', () => {
    test('доска: 25 уникальных карточек', () => {
        const game = newGame();
        expect(game.board).toHaveLength(25);
        expect(new Set(game.board.map(c => c.name)).size).toBe(25);
        game.board.forEach((card, i) => {
            expect(card.index).toBe(i);
            expect(card.uncovered).toBe(false);
        });
    });

    test('стороны: канонное распределение (1 убийца, 7 нейтралов, 8+8+1 команды)', () => {
        const game = newGame();
        expect(sideCount(game, Side.ASSASSIN)).toBe(1);
        expect(sideCount(game, Side.NEUTRAL)).toBe(7);
        expect(sideCount(game, Side.RED) + sideCount(game, Side.BLUE)).toBe(17);

        // стартовая сторона получает 9 агентов, другая — 8
        const totals = [sideCount(game, Side.RED), sideCount(game, Side.BLUE)].sort();
        expect(totals).toEqual([8, 9]);

        // счётчики согласованы с доской
        expect(game.redLeft).toBe(sideCount(game, Side.RED));
        expect(game.blueLeft).toBe(sideCount(game, Side.BLUE));
    });

    test('первая сторона управляется Math.random (> 0.5 → RED)', () => {
        const restoreRed = mockMathRandomQueue([0.9]);
        try {
            expect(newGame().move.side).toBe(Side.RED);
        }
        finally {
            restoreRed();
        }

        const restoreBlue = mockMathRandomQueue([0.1]);
        try {
            expect(newGame().move.side).toBe(Side.BLUE);
        }
        finally {
            restoreBlue();
        }
    });

    test('недостаточно слов → ошибка', () => {
        const game = new GameModel();
        expect(() => game.init(WORDS.slice(0, 24))).toThrow();
    });
});

describe('GameModel.commitHint', () => {
    test('первая шифровка: сторона = стартовая, count = n+1, событие SpymasterHint', () => {
        const restore = mockMathRandomQueue([0.9]);
        try {
            const game = newGame();
            const move = game.commitHint('ЯКОРЬ', 3);

            expect(move).toMatchObject({
                hint: 'ЯКОРЬ',
                count: 4,
                side: Side.RED,
                isInited: true,
                isFinished: false
            });

            const last = game.events[game.events.length - 1];
            expect(last).toMatchObject({
                kind: GameEventKind.SpymasterHint,
                hint: 'ЯКОРЬ',
                count: 3,          // в событие уходит ИСХОДНОЕ число
                side: Side.RED
            });
        }
        finally {
            restore();
        }
    });

    test('шифровка «0» означает все 25 слов', () => {
        const game = newGame();
        const move = game.commitHint('ВСЕ', 0);
        expect(move).not.toBe(false);
        expect((<GameMove>move).count).toBe(25);
    });

    test('вторая шифровка: сторона чередуется', () => {
        const restore = mockMathRandomQueue([0.9]);   // стартовая RED
        try {
            const game = newGame();
            game.commitHint('ПЕРВАЯ', 2);
            const second = game.commitHint('ВТОРАЯ', 2);
            expect(second).not.toBe(false);
            expect((<GameMove>second).side).toBe(Side.BLUE);
        }
        finally {
            restore();
        }
    });

    test('после завершения игры шифровка отклоняется', () => {
        const restore = mockMathRandomQueue([0.9]);
        try {
            const game = newGame();
            game.commitHint('СЛОВО', 5);
            const assassin = game.board.findIndex(c => c.side === Side.ASSASSIN);
            game.uncoverAgent(assassin);
            expect(game.isFinished).toBe(true);
            expect(game.commitHint('ПОСЛЕДНЯЯ', 1)).toBe(false);
        }
        finally {
            restore();
        }
    });
});

describe('GameModel.uncoverAgent', () => {
    test('до первой шифровки раскрытие запрещено', () => {
        const game = newGame();
        expect(game.uncoverAgent(0)).toBeNull();
    });

    test('своя сторона: count уменьшается, ход продолжается, событие AgentUncovered', () => {
        const restore = mockMathRandomQueue([0.9]);   // стартовая RED
        try {
            const game = newGame();
            game.commitHint('СЛОВО', 5);              // count = 6, side RED
            const idx = game.board.findIndex(c => c.side === Side.RED);

            const agent = game.uncoverAgent(idx);
            expect(agent).toMatchObject({ index: idx, side: Side.RED, uncovered: true });
            expect(game.move.count).toBe(5);
            expect(game.move.isFinished).toBe(false);
            expect(game.isFinished).toBe(false);
            expect(game.redLeft).toBe(8);             // было 9

            const uncoveredEvents = game.events.filter(e => e.kind === GameEventKind.AgentUncovered);
            expect(uncoveredEvents).toHaveLength(1);
        }
        finally {
            restore();
        }
    });

    test('чужая сторона: ход завершается, игра продолжается', () => {
        const restore = mockMathRandomQueue([0.9]);   // стартовая RED
        try {
            const game = newGame();
            game.commitHint('СЛОВО', 5);
            const idx = game.board.findIndex(c => c.side === Side.BLUE);

            const agent = game.uncoverAgent(idx);
            expect(agent).not.toBeNull();
            expect(game.move.isFinished).toBe(true);
            expect(game.isFinished).toBe(false);
        }
        finally {
            restore();
        }
    });

    test('исчерпан count: ход завершается', () => {
        const restore = mockMathRandomQueue([0.9]);
        try {
            const game = newGame();
            game.commitHint('СЛОВО', 1);              // count = 2
            const reds = game.board.filter(c => c.side === Side.RED).slice(0, 2);

            game.uncoverAgent(reds[0].index);
            const second = game.uncoverAgent(reds[1].index);

            expect(second).not.toBeNull();
            expect(game.move.count).toBe(0);
            expect(game.move.isFinished).toBe(true);
            expect(game.isFinished).toBe(false);
        }
        finally {
            restore();
        }
    });

    test('убийца: игра завершена, победа противоположной ходящей стороне', () => {
        const restore = mockMathRandomQueue([0.9]);   // стартовая RED
        try {
            const game = newGame();
            game.commitHint('СЛОВО', 5);
            const idx = game.board.findIndex(c => c.side === Side.ASSASSIN);

            game.uncoverAgent(idx);

            expect(game.isFinished).toBe(true);
            const finished = game.events
                .filter((e): e is GameFinished => e.kind === GameEventKind.GameFinished);
            expect(finished).toHaveLength(1);
            expect(finished[0].sideWinner).toBe(Side.BLUE);
        }
        finally {
            restore();
        }
    });

    test('все агенты стороны раскрыты: игра завершена, победа этой стороне', () => {
        const restore = mockMathRandomQueue([0.9]);   // стартовая RED (9 агентов)
        try {
            const game = newGame();
            game.commitHint('СЛОВО', 9);              // count = 10 — хватает на все 9

            const reds = game.board.filter(c => c.side === Side.RED);
            expect(reds).toHaveLength(9);
            for (const card of reds) {
                expect(game.uncoverAgent(card.index)).not.toBeNull();
            }

            expect(game.redLeft).toBe(0);
            expect(game.isFinished).toBe(true);
            const finished = game.events
                .filter((e): e is GameFinished => e.kind === GameEventKind.GameFinished);
            expect(finished[0].sideWinner).toBe(Side.RED);
        }
        finally {
            restore();
        }
    });

    test('повторное раскрытие и выход за пределы доски → null', () => {
        const restore = mockMathRandomQueue([0.9]);
        try {
            const game = newGame();
            game.commitHint('СЛОВО', 5);
            const idx = game.board.findIndex(c => c.side === Side.RED);

            expect(game.uncoverAgent(idx)).not.toBeNull();
            expect(game.uncoverAgent(idx)).toBeNull();     // уже раскрыта
            expect(game.uncoverAgent(99)).toBeNull();
            expect(game.uncoverAgent(-1)).toBeNull();
        }
        finally {
            restore();
        }
    });

    test('после завершения игры раскрытие отклоняется', () => {
        const restore = mockMathRandomQueue([0.9]);
        try {
            const game = newGame();
            game.commitHint('СЛОВО', 5);
            game.uncoverAgent(game.board.findIndex(c => c.side === Side.ASSASSIN));

            const idx = game.board.findIndex(c => c.side === Side.BLUE);
            expect(game.uncoverAgent(idx)).toBeNull();
        }
        finally {
            restore();
        }
    });
});