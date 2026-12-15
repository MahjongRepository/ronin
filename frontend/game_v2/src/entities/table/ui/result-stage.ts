import { nothing } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import { type ElementPart, type PartInfo, PartType, directive } from "lit-html/directive.js";

import { HELD_PANEL_DELAY_MS } from "@/entities/table/lib/table-panel";

const HELD_OVERLAY_ANIMATION = "overlay-held";
const STAGED_CLASS = "round-end-result--staged";

export function timelineNow(): number {
    const now = document.timeline.currentTime;
    return typeof now === "number" ? now : performance.now();
}

/** Motion is off for the element: the system's reduced motion or the board's Animations switch. */
export function motionStopped(element: Element): boolean {
    const reduced =
        typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    return reduced || element.closest('[data-motion="off"]') !== null;
}

/** Calls `onReduced` once the system asks for reduced motion; the function returned stops listening. */
export function onReducedMotion(onReduced: () => void): () => void {
    if (typeof matchMedia !== "function") {
        return () => undefined;
    }
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    function listener(event: MediaQueryListEvent): void {
        if (event.matches) {
            onReduced();
        }
    }
    query.addEventListener("change", listener);
    return () => query.removeEventListener("change", listener);
}

/** A staged result's own stages have ended, been cut short (a board hidden) or never run. */
export function stagingOver(element: Element): boolean {
    return element.closest(`.${STAGED_CLASS}`) === null;
}

function isStageAnimation(animation: Animation): boolean {
    return (
        "animationName" in animation &&
        typeof animation.animationName === "string" &&
        animation.animationName.startsWith("result-")
    );
}

function isHeldOverlayAnimation(animation: Animation): boolean {
    return (
        "animationName" in animation &&
        animation.animationName === HELD_OVERLAY_ANIMATION &&
        animation.playState !== "finished"
    );
}

/**
 * When a result's panel first shows, on the document timeline: its overlay's hold still running means this is the
 * result's first showing, from the end of the hold's delay (none for a result staged at once); an overlay whose hold is
 * over, or that never held, shows a result already seen (reopened over the game's end, back from a help panel), which
 * never stages. A panel on no overlay (a test, a storybook) shows from now as a held one would.
 */
export function firstShowingAt(element: Element): number | null {
    const overlay = element.closest(".board-overlay");
    if (overlay === null) {
        return timelineNow() + HELD_PANEL_DELAY_MS;
    }
    const hold = overlay.getAnimations().find(isHeldOverlayAnimation);
    if (hold === undefined) {
        return null;
    }
    const started = typeof hold.startTime === "number" ? hold.startTime : timelineNow();
    return started + Number(hold.effect?.getComputedTiming().delay ?? 0);
}

/**
 * What decides a result's staging: a result shown to be staged (held or at once) with motion on stages its first
 * showing; a page or viewpoint turned or motion switched off later settles it. `staged` counts only at the first
 * render: a hold that ends later changes nothing.
 */
export interface StageGate {
    readonly staged: boolean;
    readonly motion: boolean;
    readonly page: number;
    /** The seat the cards are placed around: a turned viewpoint settles the staging, as a turned page does. */
    readonly view: number;
}

export function stagesAtFirst({ motion, staged }: StageGate): boolean {
    return staged && motion;
}

function htmlElementOf(part: ElementPart): HTMLElement {
    if (!(part.element instanceof HTMLElement)) {
        throw new Error("stageResult belongs on an HTML element");
    }
    return part.element;
}

/**
 * Marks a result's root staged on its first showing, once it is on the page, its stages timed from that showing
 * (`--stage-origin`). Its stages ending or cut short (a board hidden), a page or viewpoint turned, motion switched off
 * (the board's switch or the system's) or a later showing settles it for good.
 */
class StageResult extends AsyncDirective {
    private decided = false;
    private settled = false;
    private page: number | null = null;
    private view: number | null = null;
    private stopWatchingMotion: (() => void) | null = null;
    private element: HTMLElement | null = null;

    constructor(info: PartInfo) {
        super(info);
        if (info.type !== PartType.ELEMENT) {
            throw new Error("stageResult belongs on an element");
        }
    }

    render(_gate: StageGate): typeof nothing {
        return nothing;
    }

    override update(part: ElementPart, [gate]: [StageGate]): typeof nothing {
        this.element = htmlElementOf(part);
        if (this.decided) {
            this.settleOnChange(gate);
            return nothing;
        }
        this.decided = true;
        this.page = gate.page;
        this.view = gate.view;
        if (stagesAtFirst(gate)) {
            queueMicrotask(() => this.stage());
        }
        return nothing;
    }

    private settleOnChange(gate: StageGate): void {
        if (gate.page !== this.page || gate.view !== this.view || !gate.motion) {
            this.settle();
        }
    }

    private stage(): void {
        const { element } = this;
        const showsAt = this.showingToStage();
        if (element === null || showsAt === null) {
            return;
        }
        element.style.setProperty("--stage-origin", `${showsAt - timelineNow()}ms`);
        element.classList.add(STAGED_CLASS);
        this.stopWatchingMotion = onReducedMotion(() => this.settle());
        this.settleWhenStagesEnd(element);
    }

    private settleWhenStagesEnd(element: HTMLElement): void {
        const stages = element.getAnimations({ subtree: true }).filter(isStageAnimation);
        if (stages.length > 0) {
            void Promise.allSettled(stages.map((stage) => stage.finished)).then(() =>
                this.settle(),
            );
        }
    }

    private showingToStage(): number | null {
        const { element } = this;
        if (this.settled || element === null || motionStopped(element)) {
            return null;
        }
        return firstShowingAt(element);
    }

    private settle(): void {
        this.settled = true;
        this.stopWatchingMotion?.();
        this.stopWatchingMotion = null;
        this.element?.classList.remove(STAGED_CLASS);
    }

    protected override disconnected(): void {
        this.settle();
    }
}

export const stageResult = directive(StageResult);
