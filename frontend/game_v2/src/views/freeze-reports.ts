import { type Clock } from "@/shared/clock";
import {
    type ClientMessage,
    FREEZE_CAUSE,
    FREEZE_LINK,
    FREEZE_OUTCOME,
    type Freeze,
    type FreezeLink,
    buildFreezeMessage,
} from "@/shared/protocol";
import { STALL_NOTICE_MS, type Stall } from "@/shared/websocket";

const MAX_KEPT_FREEZES = 10;

/** A freeze with when it ended on the clock, since the server may hear of it much later. */
interface KeptFreeze extends Freeze {
    readonly endedAt: number;
}

/** A time without the server that began at `since`; `lostSeat` once it cost the socket that held the seat. */
interface Outage extends Stall {
    readonly lostSeat: boolean;
}

/** A stall counted from `from` at the earliest, with nothing of what its link showed before that. */
function countedFrom({ heardFrom, lateAnswerFrom, since }: Stall, from: number): Stall {
    function counted(at: number | null): number | null {
        return at !== null && at >= from ? at : null;
    }
    return {
        heardFrom: counted(heardFrom),
        lateAnswerFrom: counted(lateAnswerFrom),
        since: Math.max(since, from),
    };
}

/**
 * What still came over a link during an outage that ended at `endedAt`. What came only as it ended is the backlog of a
 * dead link coming back, not a sign that it was alive. `dead` says only that nothing showed life: a one-way link on
 * which the server had nothing to send reads so too. A dead link that comes back more than `STALL_NOTICE_MS` before the
 * outage ends, its messages ahead of its pong, reads as `one_way`.
 */
function linkOf({ heardFrom, lateAnswerFrom }: Stall, endedAt: number): FreezeLink {
    function cameBefore(at: number | null): boolean {
        return at !== null && endedAt - at > STALL_NOTICE_MS;
    }
    if (cameBefore(lateAnswerFrom)) {
        return FREEZE_LINK.SLOW;
    }
    return cameBefore(heardFrom) ? FREEZE_LINK.ONE_WAY : FREEZE_LINK.DEAD;
}

/**
 * The freezes the page's player sat through, kept until the server can be told: a network one runs from the server's
 * last word to its next on the same socket, or, once that is lost, to the seat held on another; a page one is the page's
 * own. Only time with the page in view and the seat claimed counts, and none twice, so an outage runs at the earliest
 * from the page's last return, the seat's last return or the last outage's end, and one that ends out of view is none. A
 * freeze keeps the outcome it ended with, whatever happens to the socket later.
 */
export class FreezeReports {
    private readonly clock: Clock;
    private kept: readonly KeptFreeze[] = [];
    private omitted = 0;
    private outage: Outage | null = null;
    private inView = true;
    /** The earliest an outage may count from. */
    private countsFrom = Number.NEGATIVE_INFINITY;
    private holdsSeat = false;
    /** When the seat was first held, and when it was last won or lost; no freeze counts before the first. */
    private claimedAt = Number.POSITIVE_INFINITY;
    private seatMovedAt = Number.POSITIVE_INFINITY;

    constructor(clock: Clock) {
        this.clock = clock;
    }

    /** The server stopped answering, as a later call may correct, or, at null, answers in time again. */
    followStall(stall: Stall | null): void {
        if (!this.holdsSeat) {
            return;
        }
        if (stall === null) {
            this.endOutage();
        } else {
            this.outage = { ...countedFrom(stall, this.countsFrom), lostSeat: false };
        }
    }

    followSeat(held: boolean): void {
        const now = this.clock.now();
        this.holdsSeat = held;
        this.seatMovedAt = now;
        this.claimedAt = Math.min(this.claimedAt, now);
        if (held) {
            this.endOutage();
            this.countsFrom = now;
        } else {
            const dropped = { heardFrom: null, lateAnswerFrom: null, since: now };
            this.outage = { ...(this.outage ?? dropped), lostSeat: true };
        }
    }

    takePageFreeze(durationMs: number, endedAt: number): void {
        if (endedAt < this.claimedAt) {
            return;
        }
        const heldThen = endedAt >= this.seatMovedAt ? this.holdsSeat : !this.holdsSeat;
        const outcome = heldThen ? FREEZE_OUTCOME.RECOVERED : FREEZE_OUTCOME.RECONNECTED;
        this.keep({ cause: FREEZE_CAUSE.PAGE, durationMs, endedAt, link: null, outcome });
    }

    pageHidden(): void {
        this.inView = false;
    }

    pageShown(): void {
        this.inView = true;
        this.countsFrom = this.clock.now();
        if (this.outage !== null) {
            const { lostSeat } = this.outage;
            this.outage = { ...countedFrom(this.outage, this.countsFrom), lostSeat };
        }
    }

    /**
     * The oldest freeze kept, as the message that tells the server, and no longer kept; null for none. Taken once per
     * pong while the seat is held: the pong shows that the socket carries it, and spaces the messages.
     */
    takeMessage(): ClientMessage | null {
        const [oldest, ...rest] = this.kept;
        if (oldest === undefined || !this.holdsSeat) {
            return null;
        }
        const endedAgoMs = this.clock.now() - oldest.endedAt;
        const message = buildFreezeMessage(oldest, endedAgoMs, this.omitted);
        this.kept = rest;
        this.omitted = 0;
        return message;
    }

    private endOutage(): void {
        const { outage } = this;
        this.outage = null;
        if (outage === null || !this.inView) {
            return;
        }
        const endedAt = this.clock.now();
        const durationMs = endedAt - outage.since;
        this.countsFrom = endedAt;
        if (durationMs >= STALL_NOTICE_MS) {
            const outcome = outage.lostSeat ? FREEZE_OUTCOME.RECONNECTED : FREEZE_OUTCOME.RECOVERED;
            const link = linkOf(outage, endedAt);
            this.keep({ cause: FREEZE_CAUSE.NETWORK, durationMs, endedAt, link, outcome });
        }
    }

    private keep(freeze: KeptFreeze): void {
        const all = [...this.kept, freeze];
        this.kept = all.slice(-MAX_KEPT_FREEZES);
        this.omitted += all.length - this.kept.length;
    }
}
