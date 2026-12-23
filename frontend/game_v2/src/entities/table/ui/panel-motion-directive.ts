import { nothing } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import {
    Directive,
    type ElementPart,
    type PartInfo,
    PartType,
    directive,
} from "lit-html/directive.js";

import { type FadingPanel, type PanelFade } from "@/entities/table/lib/table-panel";

export const HELD_OVERLAY_CLASS = "board-overlay--held";
const WAITING_OVERLAY_CLASS = "board-overlay--waiting";
const PEEKING_OVERLAY_CLASS = "board-overlay--peeking";
export const PANEL_SHOWN_EVENT = "panel-shown";

/**
 * Holds the overlay `holdMs` before it fades in, until its hold animation has run, then lets the class go, so a board
 * hidden and shown again (a phone turned) never holds a panel already shown. The delay is set once, with the class: a
 * later redraw asking another never retimes a hold under way.
 */
function holdUntilShown(overlay: HTMLElement, holdMs: number): void {
    overlay.style.setProperty("--overlay-hold-ms", `${holdMs}ms`);
    overlay.classList.add(HELD_OVERLAY_CLASS, WAITING_OVERLAY_CLASS);
    const listeners = new AbortController();
    function follow(event: AnimationEvent): void {
        if (event.target !== overlay || event.animationName !== "overlay-held") {
            return;
        }
        if (event.type === "animationstart") {
            overlay.classList.remove(WAITING_OVERLAY_CLASS);
            return;
        }
        const hiddenWhileWaiting =
            event.type === "animationcancel" && overlay.classList.contains(WAITING_OVERLAY_CLASS);
        if (!hiddenWhileWaiting) {
            overlay.classList.remove(HELD_OVERLAY_CLASS, WAITING_OVERLAY_CLASS);
            listeners.abort();
            overlay.dispatchEvent(new Event(PANEL_SHOWN_EVENT));
        }
    }
    for (const type of ["animationstart", "animationend", "animationcancel"] as const) {
        overlay.addEventListener(type, follow, { signal: listeners.signal });
    }
}

class HoldPanel extends Directive {
    private decided = false;

    render(_holdMs: number | null): typeof nothing {
        return nothing;
    }

    override update(part: ElementPart, [holdMs]: [number | null]): typeof nothing {
        if (!this.decided && holdMs !== null && part.element instanceof HTMLElement) {
            holdUntilShown(part.element, holdMs);
        }
        this.decided = true;
        return nothing;
    }
}

export const holdPanel = directive(HoldPanel);

class FadeLeavingPanel extends AsyncDirective {
    private shown: FadingPanel | null = null;
    private animation: Animation | null = null;
    private leaving: HTMLElement | null = null;
    private generation = 0;

    constructor(info: PartInfo) {
        super(info);
        if (info.type !== PartType.ELEMENT) {
            throw new Error("fadeLeavingPanel belongs on an element");
        }
    }

    render(_fade: PanelFade | null, _animationsOn: boolean): typeof nothing {
        return nothing;
    }

    override update(
        part: ElementPart,
        [fade, animationsOn]: [PanelFade | null, boolean],
    ): typeof nothing {
        const { shown } = this;
        const panel = fade?.panel ?? null;
        const snaps = !animationsOn || fade?.snaps === true;
        if (snaps || panel !== shown) {
            this.cancel();
        }
        if (!snaps && panel !== shown && part.element instanceof HTMLElement) {
            if (shown === "standings") {
                this.leaveAsShown(part.element);
            } else if (shown === "round_result" && fade?.resultGaveWayToPlay === true) {
                this.leaveOnceSettled(part.element);
            }
        }
        this.shown = panel;
        return nothing;
    }

    private leaveAsShown(board: HTMLElement): void {
        const clone = board.querySelector(".board-overlay")?.cloneNode(true);
        this.afterRender(() => this.play(board, clone));
    }

    private leaveOnceSettled(board: HTMLElement): void {
        const overlay = board.querySelector(".board-overlay");
        if (overlay?.matches(`.${HELD_OVERLAY_CLASS}, .${PEEKING_OVERLAY_CLASS}`) === true) {
            return;
        }
        this.afterRender(() => this.play(board, overlay?.cloneNode(true)));
    }

    private afterRender(leave: () => void): void {
        const { generation } = this;
        queueMicrotask(() => {
            if (this.isConnected && this.generation === generation) {
                leave();
            }
        });
    }

    private play(board: HTMLElement, clone: Node | undefined): void {
        if (!(clone instanceof HTMLElement)) {
            return;
        }
        clone.classList.remove(
            HELD_OVERLAY_CLASS,
            "board-overlay--peekable",
            PEEKING_OVERLAY_CLASS,
        );
        clone.classList.add("board-overlay--leaving");
        clone.setAttribute("aria-hidden", "true");
        clone.inert = true;
        this.leaving = clone;
        board.append(clone);
        this.animation = clone.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 250,
            easing: "ease-out",
        });
        this.animation.onfinish = () => this.cancel();
    }

    private cancel(): void {
        this.generation += 1;
        this.animation?.cancel();
        this.animation = null;
        this.leaving?.remove();
        this.leaving = null;
    }

    protected override disconnected(): void {
        this.cancel();
    }
}

export const fadeLeavingPanel = directive(FadeLeavingPanel);
