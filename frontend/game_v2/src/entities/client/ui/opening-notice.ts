import { heldTileWait } from "@/entities/table";
import { DRAWN_SLOT_CLASS } from "@/entities/tile";
import { type Clock } from "@/shared/clock";

/** How long after a turn or an offer shows a finger's press was still aimed at the board before it. */
export const NOTICE_MS = 200;

export const PANEL_NOTICE_MS = 500;

export class PanelNotice {
    private shownAt = Number.POSITIVE_INFINITY;

    constructor(holdMs: number, clock: Clock) {
        requestAnimationFrame(() => {
            this.shownAt = clock.now() + holdMs;
        });
    }

    noticed(pressedAt: number): boolean {
        return pressedAt - this.shownAt >= PANEL_NOTICE_MS;
    }
}

/**
 * When the player could first see the decision now open: an offer's controls from the frame that paints them, a turn
 * once its draw shows too, which the board holds back behind the last discard while the turn is already open. A press
 * within `NOTICE_MS` of that was meant for the board before it.
 */
export class OpeningNotice {
    private offerShownAt = Number.POSITIVE_INFINITY;
    private turnShownAt = Number.POSITIVE_INFINITY;

    constructor(board: HTMLElement, clock: Clock) {
        requestAnimationFrame(() => {
            const draw = board.querySelector(`.${DRAWN_SLOT_CLASS}`);
            this.offerShownAt = clock.now();
            this.turnShownAt = this.offerShownAt + (draw === null ? 0 : heldTileWait(draw));
        });
    }

    offerNoticed(pressedAt: number): boolean {
        return pressedAt - this.offerShownAt >= NOTICE_MS;
    }

    turnNoticed(pressedAt: number): boolean {
        return pressedAt - this.turnShownAt >= NOTICE_MS;
    }
}
