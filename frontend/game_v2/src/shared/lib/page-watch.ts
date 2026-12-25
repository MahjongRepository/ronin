import { type CancelTimer, type Clock } from "@/shared/clock";

/** What a view hears of the page around it. */
export interface PageHandlers {
    /** The page's own event loop was stuck for `durationMs`, until `endedAt` on the clock, with the page in view. */
    readonly onFreeze: (durationMs: number, endedAt: number) => void;
    /** The page left the player's view; called at once for one that starts out of it. */
    readonly onHidden: () => void;
    /** The page is back in view, or its device woke. */
    readonly onShown: () => void;
    readonly onOnline: () => void;
}

/** Watch the page for a view; returns the call that stops it. */
export type WatchPage = (handlers: PageHandlers) => () => void;

/** What the browser tells of the page, for `watchPage` to read. */
export interface PageSources {
    readonly clock: Clock;
    /** Elapsed time from any origin; it may pause while the device sleeps, which then never looks like a freeze. */
    readonly elapsedNow: () => number;
    readonly hidden: () => boolean;
    /** Call `listener` as the page is shown or hidden; returns the call that stops it. */
    readonly onVisibilityChange: (listener: () => void) => () => void;
    /** Call `listener` each time the browser comes back online; returns the call that stops it. */
    readonly onOnline: (listener: () => void) => () => void;
}

const BEAT_MS = 500;
/** A beat this late is a freeze a player notices. */
const PAGE_FREEZE_MS = 1000;
/** A beat later than this slept: a browser offers to kill a page stuck that long, and elapsed time may run in a sleep. */
const LONGEST_FREEZE_MS = 30_000;
/** How far the wall runs ahead of elapsed time over one beat before the gap is a sleep that paused elapsed time. */
const SLEEP_GAP_MS = 1000;

/**
 * Beats while the page is in view and tells a late beat apart: the device slept, or the page was stuck. A hidden page
 * does not beat, since browsers throttle its timers. A stuck page is reported one beat late, as a page suspended in the
 * background may run its late timer before it hears that it had been hidden, which takes the suspicion back. A sleep
 * under `LONGEST_FREEZE_MS` with the page in view still reads as a freeze where elapsed time runs through it.
 */
class PageWatch {
    private readonly sources: PageSources;
    private readonly handlers: PageHandlers;
    private readonly unsubscribes: readonly (() => void)[];
    private stopped = false;
    private cancelBeat: CancelTimer | null = null;
    private suspected: { readonly durationMs: number; readonly endedAt: number } | null = null;

    constructor(sources: PageSources, handlers: PageHandlers) {
        this.sources = sources;
        this.handlers = handlers;
        this.unsubscribes = [
            sources.onVisibilityChange(() => this.followVisibility()),
            sources.onOnline(handlers.onOnline),
        ];
        if (sources.hidden()) {
            handlers.onHidden();
        } else {
            this.armBeat();
        }
    }

    readonly stop = (): void => {
        this.stopped = true;
        this.cancelBeat?.();
        for (const unsubscribe of this.unsubscribes) {
            unsubscribe();
        }
    };

    private followVisibility(): void {
        this.cancelBeat?.();
        this.suspected = null;
        if (this.sources.hidden()) {
            this.handlers.onHidden();
        } else {
            this.armBeat();
            this.handlers.onShown();
        }
    }

    private armBeat(): void {
        const { clock, elapsedNow } = this.sources;
        const elapsedDue = elapsedNow() + BEAT_MS;
        const wallDue = clock.now() + BEAT_MS;
        this.cancelBeat = clock.setTimer(BEAT_MS, () =>
            this.beat(elapsedNow() - elapsedDue, clock.now() - wallDue),
        );
    }

    private beat(elapsedLateMs: number, wallLateMs: number): void {
        const confirmed = this.suspected;
        const slept =
            elapsedLateMs > LONGEST_FREEZE_MS || wallLateMs - elapsedLateMs > SLEEP_GAP_MS;
        this.suspected =
            !slept && elapsedLateMs >= PAGE_FREEZE_MS
                ? { durationMs: elapsedLateMs, endedAt: this.sources.clock.now() }
                : null;
        this.armBeat();
        if (confirmed !== null) {
            this.handlers.onFreeze(confirmed.durationMs, confirmed.endedAt);
        }
        if (slept && !this.stopped) {
            this.handlers.onShown();
        }
    }
}

export function watchPage(sources: PageSources, handlers: PageHandlers): () => void {
    return new PageWatch(sources, handlers).stop;
}
