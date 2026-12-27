import { nothing } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import { type ElementPart, type PartInfo, PartType, directive } from "lit-html/directive.js";

import { COUNT_TICKS, countTickAt } from "@/entities/table/lib/result-stages";
import { formatDelta, formatPoints } from "@/entities/table/lib/round-end-display";

import {
    type StageGate,
    firstShowingAt,
    motionStopped,
    stagesAtFirst,
    stagingOver,
    timelineNow,
} from "./result-stage";

/**
 * One of a seat card's figures (its change or the total it leads to), the change and total it is drawn from, when a
 * staged panel starts counting them (ms from the panel showing) and what decides whether it does.
 */
export interface CountedFigures {
    readonly figure: "delta" | "after";
    readonly delta: number;
    readonly after: number;
    readonly countAt: number;
    readonly gate: StageGate;
}

const POINTS_STEP = 100;

function deltaText(share: number | null): string {
    return share === null || share === 0 ? "" : formatDelta(share);
}

function countedShare(delta: number, tick: number): number {
    return tick >= COUNT_TICKS
        ? delta
        : Math.trunc((delta * tick) / (COUNT_TICKS * POINTS_STEP)) * POINTS_STEP;
}

/**
 * Writes a seat card's change or total into its element, final from its first render. A staged result's first
 * showing (`firstShowingAt`) then counts it: the change from nothing and the total from the score before it, from
 * `countAt` past the showing, in whole hundreds. A page or viewpoint turned, figures
 * changed or motion switched off (the board's switch or the system's) write the final value for good.
 */
class CountSeatFigure extends AsyncDirective {
    private element: Element | null = null;
    private shown: CountedFigures | null = null;
    private settled = false;
    private timer: ReturnType<typeof setTimeout> | null = null;
    private frame: number | null = null;

    constructor(info: PartInfo) {
        super(info);
        if (info.type !== PartType.ELEMENT) {
            throw new Error("countSeatFigure belongs on an element");
        }
    }

    render(_figures: CountedFigures): typeof nothing {
        return nothing;
    }

    override update(part: ElementPart, [figures]: [CountedFigures]): typeof nothing {
        this.element = part.element;
        const previous = this.shown;
        this.shown = figures;
        if (previous === null) {
            this.write(figures.delta);
            if (stagesAtFirst(figures.gate)) {
                queueMicrotask(() => this.readStartBeforeAnyFigureWrites());
            }
        } else if (this.endsCount(previous, figures)) {
            this.settle();
        }
        return nothing;
    }

    private endsCount(previous: CountedFigures, next: CountedFigures): boolean {
        return (
            this.settled ||
            !next.gate.motion ||
            previous.gate.page !== next.gate.page ||
            previous.gate.view !== next.gate.view ||
            previous.delta !== next.delta ||
            previous.after !== next.after
        );
    }

    private readStartBeforeAnyFigureWrites(): void {
        const startsAt = this.countStart();
        if (startsAt !== null) {
            queueMicrotask(() => this.startCount(startsAt));
        }
    }

    private startCount(startsAt: number): void {
        if (this.settled) {
            return;
        }
        this.write(null);
        this.timer = setTimeout(
            () => this.firstFrame(startsAt),
            Math.max(0, startsAt - timelineNow()),
        );
    }

    private countStart(): number | null {
        const { element, shown } = this;
        if (this.settled || element === null || shown === null || motionStopped(element)) {
            return null;
        }
        const showsAt = firstShowingAt(element);
        return showsAt === null ? null : showsAt + shown.countAt;
    }

    private firstFrame(startsAt: number): void {
        this.timer = null;
        this.frame = requestAnimationFrame((now) => this.tick(now, startsAt));
    }

    private tick(now: number, startsAt: number): void {
        const { shown } = this;
        if (shown === null || this.motionGone()) {
            this.settle();
            return;
        }
        const tick = countTickAt(now - startsAt);
        this.write(countedShare(shown.delta, tick));
        this.nextFrame(tick, startsAt);
    }

    private nextFrame(tick: number, startsAt: number): void {
        if (tick < COUNT_TICKS) {
            this.frame = requestAnimationFrame((next) => this.tick(next, startsAt));
            return;
        }
        this.frame = null;
        this.settled = true;
    }

    private motionGone(): boolean {
        return this.element === null || motionStopped(this.element) || stagingOver(this.element);
    }

    private settle(): void {
        this.settled = true;
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        if (this.frame !== null) {
            cancelAnimationFrame(this.frame);
            this.frame = null;
        }
        this.write(this.shown?.delta ?? 0);
    }

    private write(share: number | null): void {
        const { element, shown } = this;
        if (element === null || shown === null) {
            return;
        }
        const text =
            shown.figure === "after"
                ? formatPoints(shown.after - shown.delta + (share ?? 0))
                : deltaText(share);
        if (element.textContent !== text) {
            element.textContent = text;
        }
    }

    protected override disconnected(): void {
        this.settle();
    }

    protected override reconnected(): void {
        this.write(this.shown?.delta ?? 0);
    }
}

export const countSeatFigure = directive(CountSeatFigure);
