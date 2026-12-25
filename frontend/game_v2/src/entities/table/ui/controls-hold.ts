import { hideFor } from "./tile-hold-player";

const HELD_CONTROLS = "[data-tile-hold]";

interface HeldControls {
    readonly animation: Animation;
    readonly decision: string;
}

/**
 * Hides a new decision's controls until the tile it is about shows. `data-tile-hold` names the decision: once its
 * controls showed, no redraw, reopening or later move hides them again.
 */
export class ControlsHold {
    private shown: string | null = null;
    private held: HeldControls | null = null;

    follow(board: ParentNode, tileShowsIn: number): void {
        const controls = board.querySelector<HTMLElement>(HELD_CONTROLS);
        const decision = controls?.dataset.tileHold;
        if (decision !== undefined && decision === this.shown) {
            return;
        }
        this.stop();
        if (controls === null || decision === undefined) {
            return;
        }
        if (tileShowsIn > 0) {
            const animation = hideFor(controls, tileShowsIn);
            animation.onfinish = () => this.reveal();
            this.held = { animation, decision };
        } else {
            this.shown = decision;
        }
    }

    /** Show held controls at once, as the board shows its tiles when its motion is cut short. */
    reveal(): void {
        this.shown = this.held?.decision ?? this.shown;
        this.stop();
    }

    private stop(): void {
        if (this.held !== null) {
            this.held.animation.onfinish = null;
            this.held.animation.cancel();
            this.held = null;
        }
    }
}
