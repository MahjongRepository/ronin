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

/** Call `onShown` in the first frame that shows what `selector` finds, however the board moves its hold meanwhile. */
function followShown(board: HTMLElement, selector: string, onShown: () => void): void {
    requestAnimationFrame(() => {
        const element = board.querySelector(selector);
        if (element !== null && heldTileWait(element) > 0) {
            followShown(board, selector, onShown);
        } else {
            onShown();
        }
    });
}

/**
 * When the player could first see the decision now open: an offer once its controls show, a turn once its draw does,
 * both of which the board holds back behind the last discard while the decision is already open. A press within
 * `NOTICE_MS` of that was meant for the board before it.
 */
export class OpeningNotice {
    private offerShownAt = Number.POSITIVE_INFINITY;
    private turnShownAt = Number.POSITIVE_INFINITY;

    constructor(board: HTMLElement, clock: Clock) {
        followShown(board, ".decision-controls", () => {
            this.offerShownAt = clock.now();
        });
        followShown(board, `.${DRAWN_SLOT_CLASS}`, () => {
            this.turnShownAt = clock.now();
        });
    }

    /** Whether the controls and the draw both showed by then, so an answer was not given blind. */
    shown(pressedAt: number): boolean {
        return pressedAt >= Math.max(this.offerShownAt, this.turnShownAt);
    }

    offerNoticed(pressedAt: number): boolean {
        return pressedAt - this.offerShownAt >= NOTICE_MS;
    }

    turnNoticed(pressedAt: number): boolean {
        return pressedAt - this.turnShownAt >= NOTICE_MS;
    }
}
