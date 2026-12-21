import { type ArrivalClass, type TileMove } from "@/shared/protocol";

const COMPRESSED_EDGE_MS = 75;
const ARRIVAL_BEAT_MS = 300;
const MAX_QUEUED_BEATS = 4;
const MAX_QUEUE_AGE_MS = 1200;

export interface QueuedArrival<TEvent> {
    readonly event: TEvent;
    readonly receivedAt: number;
    readonly arrival: ArrivalClass;
}

export interface ArrivalPace<TEvent> {
    readonly queue: readonly QueuedArrival<TEvent>[];
    readonly awaitingBeat: boolean;
    readonly previousMove: { readonly move: TileMove; readonly receivedAt: number } | null;
    readonly lastBeatAt: number | null;
    readonly afterJump: boolean;
}

export interface PaceStep<TEvent> {
    readonly state: ArrivalPace<TEvent>;
    readonly release: readonly TEvent[];
    readonly wakeAt: number | null;
}

export const ARRIVAL_PACE_CLEARED: ArrivalPace<never> = {
    afterJump: false,
    awaitingBeat: false,
    lastBeatAt: null,
    previousMove: null,
    queue: [],
};

export function takesArrivalBeat(arrival: ArrivalClass): boolean {
    return arrival.kind === "move" && arrival.move !== "draw_notice";
}

function opensWait(arrival: ArrivalClass): boolean {
    return arrival.kind === "wait_opening" || (arrival.kind === "move" && arrival.opensWait);
}

function lastBeatAfter<TEvent>(
    released: readonly QueuedArrival<TEvent>[],
    lastBeatAt: number | null,
    at: number,
): number | null {
    return released.some((entry) => takesArrivalBeat(entry.arrival)) ? at : lastBeatAt;
}

function nextWake<TEvent>(state: ArrivalPace<TEvent>): number | null {
    const [head] = state.queue;
    if (head === undefined) {
        return null;
    }
    const ageLimit = head.receivedAt + MAX_QUEUE_AGE_MS;
    return state.lastBeatAt === null
        ? ageLimit
        : Math.min(state.lastBeatAt + ARRIVAL_BEAT_MS, ageLimit);
}

function releaseAll<TEvent>(
    state: ArrivalPace<TEvent>,
    released: readonly QueuedArrival<TEvent>[],
    at: number,
    afterJump: boolean,
): PaceStep<TEvent> {
    return {
        release: released.map((entry) => entry.event),
        state: {
            ...state,
            afterJump,
            awaitingBeat: false,
            lastBeatAt: lastBeatAfter(released, state.lastBeatAt, at),
            queue: [],
        },
        wakeAt: null,
    };
}

function releaseDue<TEvent>(state: ArrivalPace<TEvent>, at: number): PaceStep<TEvent> {
    let { lastBeatAt } = state;
    let dueCount = 0;
    for (const entry of state.queue) {
        if (takesArrivalBeat(entry.arrival)) {
            if (lastBeatAt !== null && at < lastBeatAt + ARRIVAL_BEAT_MS) {
                break;
            }
            lastBeatAt = at;
        }
        dueCount += 1;
    }
    const released = state.queue.slice(0, dueCount);
    const queue = state.queue.slice(dueCount);
    const releasedBeat = released.some((entry) => takesArrivalBeat(entry.arrival));
    const next: ArrivalPace<TEvent> = {
        ...state,
        awaitingBeat: queue.length === 0 && state.awaitingBeat && !releasedBeat,
        lastBeatAt,
        queue,
    };
    return { release: released.map((entry) => entry.event), state: next, wakeAt: nextWake(next) };
}

function headTooOld<TEvent>(state: ArrivalPace<TEvent>, at: number): boolean {
    const [head] = state.queue;
    return head !== undefined && at - head.receivedAt >= MAX_QUEUE_AGE_MS;
}

function isCompressedEdge<TEvent>(
    state: ArrivalPace<TEvent>,
    arrival: ArrivalClass,
    at: number,
): boolean {
    const previous = state.previousMove;
    return (
        arrival.kind === "move" &&
        arrival.move !== "discard" &&
        previous !== null &&
        previous.move === "discard" &&
        at - previous.receivedAt < COMPRESSED_EDGE_MS
    );
}

function endsAfterJump<TEvent>(
    state: ArrivalPace<TEvent>,
    arrival: ArrivalClass,
    at: number,
): boolean {
    const previous = state.previousMove;
    return (
        arrival.kind === "move" &&
        previous !== null &&
        at - previous.receivedAt >= COMPRESSED_EDGE_MS
    );
}

function holds<TEvent>(state: ArrivalPace<TEvent>): boolean {
    return state.queue.length > 0 || state.awaitingBeat;
}

function paceHeld<TEvent>(state: ArrivalPace<TEvent>, at: number): PaceStep<TEvent> {
    const beatsQueued = state.queue.filter((entry) => takesArrivalBeat(entry.arrival)).length;
    if (beatsQueued > MAX_QUEUED_BEATS || headTooOld(state, at)) {
        return releaseAll(state, state.queue, at, true);
    }
    return releaseDue(state, at);
}

export function arriveAtPace<TEvent>(
    state: ArrivalPace<TEvent>,
    entry: QueuedArrival<TEvent>,
    decisionPending: boolean,
): PaceStep<TEvent> {
    const { arrival, receivedAt: at } = entry;
    if (arrival.kind === "boundary") {
        const step = releaseAll(
            state,
            [...state.queue, entry],
            at,
            arrival.newHand ? false : state.afterJump,
        );
        return { ...step, state: { ...step.state, previousMove: null } };
    }
    const moved: ArrivalPace<TEvent> =
        arrival.kind === "move"
            ? { ...state, previousMove: { move: arrival.move, receivedAt: at } }
            : state;
    const latched = state.afterJump && !endsAfterJump(state, arrival, at);
    if (
        arrival.kind === "move" &&
        (decisionPending || state.queue.some((queued) => opensWait(queued.arrival)))
    ) {
        return releaseAll(moved, [...state.queue, entry], at, latched);
    }
    if (latched) {
        return releaseAll(moved, [entry], at, true);
    }
    const unlatched: ArrivalPace<TEvent> = { ...moved, afterJump: false };
    if (!holds(state)) {
        if (!isCompressedEdge(state, arrival, at)) {
            return releaseAll(unlatched, [entry], at, false);
        }
        return paceHeld({ ...unlatched, awaitingBeat: true, queue: [entry] }, at);
    }
    return paceHeld({ ...unlatched, queue: [...state.queue, entry] }, at);
}

export function wakeArrivalPace<TEvent>(state: ArrivalPace<TEvent>, at: number): PaceStep<TEvent> {
    if (state.queue.length === 0) {
        return { release: [], state, wakeAt: null };
    }
    return paceHeld(state, at);
}
