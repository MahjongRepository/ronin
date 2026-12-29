export const PING_INTERVAL_MS = 3000;
/** How long a ping may go unanswered before the player is told. */
export const STALL_NOTICE_MS = 3000;
/** How long a ping may go unanswered before the connection is taken for lost. */
export const GIVE_UP_MS = 12_000;
/** A timer this late ran over a sleep, whose waiting frames are not read yet, so one is excused until an answer comes. */
const LATE_TIMER_MS = 2000;

export interface HeartbeatListeners {
    readonly onLost: () => void;
    readonly onStall: (stalled: boolean) => void;
    readonly ping: () => void;
}

/**
 * Asks an open socket's server for an answer over and over, since a dead link closes no socket by itself. A stall ends
 * only on an answer within `STALL_NOTICE_MS`, so its notice stands steady on a slow link that still answers.
 */
export class Heartbeat {
    private readonly listeners: HeartbeatListeners;
    private mayOversleep = true;
    private pingedAt: number | null = null;
    private stalled = false;
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(listeners: HeartbeatListeners) {
        this.listeners = listeners;
    }

    start(): void {
        this.runAfter(PING_INTERVAL_MS, () => this.ping());
    }

    stop(): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
            this.timer = null;
        }
        this.mayOversleep = true;
        this.pingedAt = null;
        this.stalled = false;
    }

    takeAnswer(): void {
        if (this.pingedAt === null) {
            return;
        }
        const inTime = performance.now() - this.pingedAt <= STALL_NOTICE_MS;
        this.mayOversleep = true;
        this.pingedAt = null;
        if (!inTime) {
            this.setStalled(true);
            this.ping();
            return;
        }
        this.setStalled(false);
        this.start();
    }

    private ping(): void {
        this.pingedAt = performance.now();
        if (this.stalled) {
            this.runAfter(GIVE_UP_MS, () => this.listeners.onLost());
        } else {
            this.runAfter(STALL_NOTICE_MS, () => this.reportStall());
        }
        this.listeners.ping();
    }

    private reportStall(): void {
        this.runAfter(GIVE_UP_MS - STALL_NOTICE_MS, () => this.listeners.onLost());
        this.setStalled(true);
    }

    private setStalled(stalled: boolean): void {
        if (stalled !== this.stalled) {
            this.stalled = stalled;
            this.listeners.onStall(stalled);
        }
    }

    private runAfter(delayMs: number, run: () => void): void {
        if (this.timer !== null) {
            clearTimeout(this.timer);
        }
        const dueAt = performance.now() + delayMs;
        this.timer = setTimeout(() => {
            this.timer = null;
            if (this.mayOversleep && performance.now() - dueAt > LATE_TIMER_MS) {
                this.mayOversleep = false;
                this.ping();
            } else {
                run();
            }
        }, delayMs);
    }
}
