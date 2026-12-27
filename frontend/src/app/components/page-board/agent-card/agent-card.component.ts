import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { Side } from '../../../../../../server/src/model/agent_side';

@Component({
    selector: 'app-agent-card',
    templateUrl: './agent-card.component.html',
    styleUrls: ['./agent-card.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false
})
export class AgentCardComponent {
    /**
     * Пиксельные персонажи для раскрытых карточек (ассеты: src/assets/characters/,
     * спецификация — frontend/ASSETS-SPEC.md).
     * Картинка стороны видна только когда сторона известна: капитану — сразу,
     * обычному игроку — после раскрытия (сервер скрывает сторону до uncover).
     */
    private static readonly CHARACTERS: { [side: number]: string } = {
        [Side.RED]: 'assets/characters/agent-red.png',
        [Side.BLUE]: 'assets/characters/agent-blue.png',
        [Side.ASSASSIN]: 'assets/characters/agent-assassin.png',
        [Side.NEUTRAL]: 'assets/characters/agent-neutral.png',
    };

    @Input() name = '';
    @Input() side = Side.UNKNOWN;
    @Input() uncovered = false;
    @Input() uncoveringInProgress: number | boolean = false;
    @Input() fontSize = 0;

    BLUE = Side.BLUE;
    RED = Side.RED;
    NEUTRAL = Side.NEUTRAL;
    BLACK = Side.ASSASSIN;
    UNKNOWN = Side.UNKNOWN;

    get characterSrc(): string | null {
        return AgentCardComponent.CHARACTERS[this.side] ?? null;
    }
}