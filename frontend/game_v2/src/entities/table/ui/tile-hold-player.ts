import { BOARD_MOTION, drawCueCourse } from "@/entities/table/lib/board-motion";

import { type TileSite } from "./board-motion-snapshot";

interface TileHold {
    readonly animation: Animation;
    readonly effect: KeyframeEffect;
}

interface HoldTiming {
    readonly ms: number;
    readonly cue: number;
}

/** How long each hold keeps its tile hidden before its cue shows it. */
const hiddenMs = new Map<Animation, number>();

function rememberHold(hold: Animation, ms: number): void {
    for (const known of hiddenMs.keys()) {
        if (known.playState === "idle") {
            hiddenMs.delete(known);
        }
    }
    hiddenMs.set(hold, ms);
}

/** Hides `target` for `ms`, which `heldTileWait` then reads off it. */
export function hideFor(target: HTMLElement, ms: number): Animation {
    const animation = target.animate([{ visibility: "hidden" }, { visibility: "hidden" }], {
        duration: ms,
        fill: "both",
    });
    rememberHold(animation, ms);
    return animation;
}

function hiddenLeft(hold: Animation): number {
    return Math.max(0, (hiddenMs.get(hold) ?? 0) - Number(hold.currentTime ?? 0));
}

function holdsTileIn(slot: Element, { effect, playState }: Animation): boolean {
    return playState !== "idle" && effect instanceof KeyframeEffect && slot.contains(effect.target);
}

/** How long until the tile held in `slot` shows; 0 for one already showing. Read off the hold's own timeline, since its finish event comes late. */
export function heldTileWait(slot: Element): number {
    const holds = [...hiddenMs.keys()].filter((hold) => holdsTileIn(slot, hold));
    return Math.max(0, ...holds.map(hiddenLeft));
}

const RAISED = `0 ${-100 * BOARD_MOTION.drawCueDrop}%`;

function holdLength(hold: number, cue: number): number {
    return (hold > 0 ? hold : BOARD_MOTION.leadIn) + cue;
}

function cueFrames(hold: number, cue: number): Keyframe[] {
    const [start, settle, end] = drawCueCourse(hold, cue);
    return [
        { ...start, translate: RAISED, visibility: hold > 0 ? "hidden" : "visible" },
        { ...settle, translate: RAISED, visibility: "visible" },
        { ...end, translate: "0 0", visibility: "visible" },
    ].map(({ travelled: _travelled, ...frame }) => frame);
}

export class TileHoldPlayer {
    private readonly running = new Map<string, TileHold>();

    get suspended(): boolean {
        return [...this.running.values()].some(({ effect }) => effect.target === null);
    }

    /** How long until every tile this player holds in `slot` shows. */
    showsIn(slot: Element): number {
        const held = [...this.running.values()].filter(({ effect }) =>
            slot.contains(effect.target),
        );
        return Math.max(0, ...held.map(({ animation }) => hiddenLeft(animation)));
    }

    prepareRender(): void {
        for (const { effect } of this.running.values()) {
            effect.target = null;
        }
    }

    reconcile(after: ReadonlyMap<string, TileSite>): void {
        for (const [key, active] of this.running) {
            const next = after.get(key);
            if (next === undefined) {
                this.stop(key);
            } else {
                active.effect.target = next.element;
            }
        }
    }

    play(key: string, target: HTMLElement, { cue, ms }: HoldTiming): void {
        this.stop(key);
        const animation =
            cue > 0
                ? target.animate(cueFrames(ms, cue), {
                      duration: holdLength(ms, cue),
                      fill: "backwards",
                  })
                : hideFor(target, ms);
        if (!(animation.effect instanceof KeyframeEffect)) {
            animation.cancel();
            throw new Error("Tile hold requires a keyframe effect");
        }
        rememberHold(animation, ms);
        this.running.set(key, { animation, effect: animation.effect });
        animation.onfinish = () => this.stop(key);
    }

    extend(ms: number): void {
        for (const { animation } of this.running.values()) {
            const hidden = hiddenMs.get(animation) ?? 0;
            if (hidden - Number(animation.currentTime ?? 0) < ms) {
                animation.currentTime = hidden - ms;
            }
        }
    }

    private stop(key: string): void {
        const active = this.running.get(key);
        if (active === undefined) {
            return;
        }
        active.animation.onfinish = null;
        active.animation.cancel();
        this.running.delete(key);
    }

    cancel(): void {
        for (const key of this.running.keys()) {
            this.stop(key);
        }
    }
}
