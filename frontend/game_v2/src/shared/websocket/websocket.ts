import { type CancelTimer, type Clock, browserClock } from "@/shared/clock";
import {
    CLOSE_CODE,
    type ClientMessage,
    SESSION_ERROR_CODE,
    SESSION_MESSAGE_TYPE,
    WIRE_KEY,
    buildPingMessage,
    decodeWireMessage,
    encodeWireMessage,
} from "@/shared/protocol";

/** A server that does not answer in time, on the socket's clock. */
export interface Stall {
    /** When it began; a page that slept through part of it counts it from its wake. */
    readonly since: number;
    /**
     * When the first frame came that shows messages still arriving while the ping goes unanswered, too late after the
     * ping to have been on its way before the link broke, and when the first late pong did; null for none.
     */
    readonly heardFrom: number | null;
    readonly lateAnswerFrom: number | null;
}

/** What one socket reports; after `onClose` it reports nothing more. */
export interface SocketHandlers {
    readonly onOpen: () => void;
    readonly onMessage: (message: Record<string, unknown>) => void;
    readonly onClose: (code: number, reason: string) => void;
    /** The browser's socket error, which its close follows. */
    readonly onError: (detail: string) => void;
    /** A frame that decodes into no message: not binary, not MessagePack, or not an object. */
    readonly onUndecodableFrame: (detail: string) => void;
    /** The connection's round trip as the median of its latest pings, in milliseconds, after each pong. */
    readonly onRoundTrip: (roundTripMs: number) => void;
    /**
     * The server stopped answering in time: a ping unanswered with nothing else heard for `STALL_NOTICE_MS`, or
     * unanswered for `GIVE_UP_MS` whatever else was heard. Called again as what is known of the stall changes; null once
     * a ping is answered within `STALL_NOTICE_MS`, which nothing else ends.
     */
    readonly onStall: (stall: Stall | null) => void;
    /** A socket that had reported its server as silent has closed after all, so nothing is left to disconnect. */
    readonly onReleased: () => void;
}

/**
 * One connection attempt: it never reconnects by itself, and `disconnect` silences and closes it. One that reported its
 * own server as silent stays open until then (`GameSocket`).
 */
export interface GameConnection {
    readonly send: (message: ClientMessage) => void;
    readonly disconnect: () => void;
    /** How long a silent server is waited for before the silence is reported as a close, from the client's policy. */
    readonly setSilenceLimit: (limitMs: number) => void;
    /** Ask at once whether the open connection still answers, rather than at the next ping. */
    readonly probe: () => void;
}

export type ConnectSocket = (url: string, handlers: SocketHandlers) => GameConnection;

/** Why the socket itself took its connection for lost, as the reason of the close it reports. */
export const SILENCE_CLOSE_REASON = {
    PINGS_UNANSWERED: "pings_unanswered",
    SERVER_SILENT: "server_silent",
} as const;

const SILENCE_CLOSE_REASONS: ReadonlySet<string> = new Set(Object.values(SILENCE_CLOSE_REASON));

/** Whether a close is the socket's own giving up on a silent server, the socket itself still open. */
export function isSilenceClose(reason: string): boolean {
    return SILENCE_CLOSE_REASONS.has(reason);
}

type SilenceCloseReason = (typeof SILENCE_CLOSE_REASON)[keyof typeof SILENCE_CLOSE_REASON];

/**
 * The silence a socket waits for until the client sets its limit from a wait the server names: the client's own bound
 * on the identity exchange, which the server answers at once, so it mirrors no server pacing.
 */
export const DEFAULT_SERVER_SILENCE_LIMIT_MS = 90_000;
/** Short, so a connection that dies right after a pong is still given up within ten seconds of it. */
export const PING_INTERVAL_MS = 2000;
const ROUND_TRIP_SAMPLES = 5;
/** How long a ping may go unanswered, with no other frame heard meanwhile, before the socket reports a stall. */
export const STALL_NOTICE_MS = 3000;
/**
 * How long the same quiet may last before the connection is taken for lost, and how long a ping may go unanswered while
 * other frames still arrive, as when only what the page sends is stuck, before that is a stall.
 */
export const GIVE_UP_MS = 8000;
/** How long a ping may go unanswered before the connection is taken for lost, whatever else is heard. */
export const PING_GIVE_UP_MS = 2 * GIVE_UP_MS;
/**
 * How long after a ping its pong should have come: twice the last round trip and some jitter, or a guess before the
 * first. A frame later than that, with no pong, was not on its way when a two-way link broke, so messages still arrive.
 */
const PONG_JITTER_MS = 250;
const FIRST_PONG_DUE_MS = 1000;
/** The socket looks at its state at least this often, so a look this late ran over a sleep or a stuck page. */
const LOOK_INTERVAL_MS = 1000;
/** What a page that slept or returned is given to read the frames that waited for it, before its server is judged. */
const WAKE_GRACE_MS = 3000;
/** How often that puts a verdict off until a ping is answered, so a page that always looks late still gives up. */
const MAX_GRACES = 3;
/** How many looks past its limit a silent server is given, which a page that slept needs to read what waited. */
const SILENT_LOOKS = 3;

type DecodedFrame =
    | { readonly ok: true; readonly message: Record<string, unknown> }
    | { readonly ok: false; readonly detail: string };

interface PingInFlight {
    readonly id: number;
    readonly sentAt: number;
    /** When the ping was sent, or the last frame since was heard. */
    readonly quietFrom: number;
    /** When the first frame came that a two-way link would have brought only after the pong, or null. */
    readonly heardFrom: number | null;
}

function isPong(message: Record<string, unknown>): boolean {
    return message[WIRE_KEY.SESSION_TYPE] === SESSION_MESSAGE_TYPE.PONG;
}

/**
 * A rate limit refusal that may be the ping's: one naming a wait refused an answer instead. The server tags neither a
 * refused ping nor a refused resync, so a resync's refusal also drops the ping in flight, until the next one.
 */
function mayRefusePing(message: Record<string, unknown>): boolean {
    return (
        message[WIRE_KEY.SESSION_TYPE] === SESSION_MESSAGE_TYPE.ERROR &&
        message[WIRE_KEY.SESSION_ERROR_CODE] === SESSION_ERROR_CODE.RATE_LIMITED &&
        message[WIRE_KEY.WAIT_ID] === undefined
    );
}

function median(samples: readonly number[]): number {
    const sorted = samples.toSorted((first, second) => first - second);
    const middle = sorted[Math.floor((sorted.length - 1) / 2)];
    if (middle === undefined) {
        throw new RangeError("no median of an empty list of samples");
    }
    return middle;
}

function decodeFrame(data: unknown): DecodedFrame {
    if (!(data instanceof ArrayBuffer)) {
        return { detail: "Received a non-binary frame", ok: false };
    }
    try {
        return { message: decodeWireMessage(new Uint8Array(data)), ok: true };
    } catch {
        return { detail: "Failed to decode a MessagePack frame", ok: false };
    }
}

/**
 * The game server socket as an IO adapter: it decodes MessagePack frames and reports open, message, close and
 * error to its handlers, and decides nothing. A server silent longer than the limit the client sets (any legitimate
 * wait, by its policy) is reported as a close, measured on the steady clock, so the first check after a device wake
 * sees the whole gap and a wall clock set back hides no silence; a wall stepped forward (unless undoing a recent back
 * step) looks like a sleep, so a healthy socket is then reported silent and reconnected.
 *
 * It pings the server from its open on, one ping in flight at a time, and keeps the pongs to itself: each reports the
 * median of the latest round trips, so one late answer (a device waking) does not move it. A pong counts only for the
 * ping whose id it carries. It is no sign of the game's life (the endpoint answers it without the session), so it never
 * holds the silence watchdog off.
 *
 * A ping unanswered with no other frame heard meanwhile is a stall after `STALL_NOTICE_MS` and a lost connection,
 * reported as a close, after `GIVE_UP_MS`, or twice the last round trip on a link that answers later than that allows;
 * any frame starts that count over. Frames alone do not hold it off for good, since what the page sends may be stuck
 * while the server is still heard: the ping's own age makes a stall at `GIVE_UP_MS` and a lost connection at
 * `PING_GIVE_UP_MS`. A stall ends only on a ping answered within `STALL_NOTICE_MS`, so it stands steady on a slow or
 * one-way link; a late answer is followed by another ping at once, which on a healthy link ends it one round trip later.
 * A ping the server refused for its rate limit measures nothing (`mayRefusePing`), so all of it waits for the next one.
 *
 * One timer looks at all of this. A look that comes late means that the page did not run: nothing is judged for
 * `WAKE_GRACE_MS`, so the frames that waited are read first, and a stall counts from the wake. A `probe` on the page's
 * return puts the verdict off the same way.
 *
 * A socket taken for lost is silenced but not closed: its close frame could reach the server ahead of the reconnect
 * once the network is back, which reads as the player leaving, and a game nobody else is connected to ends at that. Its
 * owner disconnects it once the seat is held elsewhere or given up, unless it closed meanwhile (`onReleased`).
 */
export class GameSocket implements GameConnection {
    private readonly ws: WebSocket;
    private readonly handlers: SocketHandlers;
    private readonly clock: Clock;
    private silenceLimitMs = DEFAULT_SERVER_SILENCE_LIMIT_MS;
    private lastFrameAt = 0;
    private silentLooks = 0;
    private lastPingId = 0;
    private nextPingAt = 0;
    private pingInFlight: PingInFlight | null = null;
    private roundTrips: readonly number[] = [];
    private stall: Stall | null = null;
    private lastAnswerMs: number | null = null;
    private wokeAt = Number.NEGATIVE_INFINITY;
    private judgeFrom = Number.NEGATIVE_INFINITY;
    private graces = 0;
    /** When the next look is due, or null while the socket is not open or no longer watched. */
    private lookDue: number | null = null;
    private cancelLook: CancelTimer | null = null;

    constructor(url: string, handlers: SocketHandlers, clock: Clock = browserClock) {
        this.handlers = handlers;
        this.clock = clock;
        this.ws = new WebSocket(url);
        this.ws.binaryType = "arraybuffer";
        this.listen();
    }

    send(message: ClientMessage): void {
        if (this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(encodeWireMessage(message));
        }
    }

    disconnect(): void {
        this.detach();
        this.ws.close();
    }

    setSilenceLimit(limitMs: number): void {
        this.silenceLimitMs = limitMs;
    }

    probe(): void {
        const now = this.clock.now();
        if (this.lookDue === null) {
            return;
        }
        if (this.pingInFlight === null) {
            this.nextPingAt = now;
        } else if (now >= this.judgeFrom) {
            this.putOffVerdict(now);
        }
        this.look();
    }

    private listen(): void {
        this.ws.onopen = () => {
            const now = this.clock.now();
            this.lastFrameAt = now;
            this.lookDue = now;
            this.nextPingAt = now;
            this.look();
            this.handlers.onOpen();
        };
        this.ws.onmessage = (event: MessageEvent) => this.receive(event.data);
        this.ws.onclose = (event: CloseEvent) => this.finish(event.code, event.reason);
        this.ws.onerror = () => this.handlers.onError("WebSocket error");
    }

    private receive(data: unknown): void {
        const now = this.clock.now();
        this.noticeSleep(now);
        const frame = decodeFrame(data);
        const pinged = this.pingInFlight;
        const roundTrip = frame.ok ? this.settlePing(frame.message, now) : null;
        if (pinged !== null && roundTrip !== null) {
            this.takeAnswer(pinged, now);
        } else {
            this.hearFrame(now);
        }
        if (frame.ok && isPong(frame.message)) {
            this.reportRoundTrip(roundTrip);
            return;
        }
        this.lastFrameAt = now;
        this.silentLooks = 0;
        if (frame.ok) {
            this.handlers.onMessage(frame.message);
        } else {
            this.handlers.onUndecodableFrame(frame.detail);
        }
    }

    /** Look at what is due: the next ping, a stall, or the end of a connection whose server is not heard. */
    private look(): void {
        const now = this.clock.now();
        this.noticeSleep(now);
        if (this.isServerSilent(now)) {
            this.giveUp(SILENCE_CLOSE_REASON.SERVER_SILENT);
            return;
        }
        if (this.pingInFlight === null && now >= this.nextPingAt) {
            this.ping(now);
        }
        if (this.pingInFlight !== null && this.judge(this.pingInFlight, now)) {
            this.giveUp(SILENCE_CLOSE_REASON.PINGS_UNANSWERED);
            return;
        }
        this.armLook(now);
    }

    private armLook(now: number): void {
        if (this.lookDue === null) {
            return;
        }
        const ping = this.pingInFlight;
        const nextAt = ping === null ? this.nextPingAt : this.verdictAt(ping);
        this.lookDue = Math.min(now + LOOK_INTERVAL_MS, Math.max(now, nextAt));
        this.cancelLook?.();
        this.cancelLook = this.clock.setTimer(this.lookDue - now, () => this.look());
    }

    private noticeSleep(now: number): void {
        if (this.lookDue === null || now - this.lookDue <= LOOK_INTERVAL_MS) {
            return;
        }
        this.lookDue = now;
        this.wokeAt = now;
        this.putOffVerdict(now);
        if (this.stall !== null) {
            this.reportStall({ heardFrom: null, lateAnswerFrom: null, since: now });
        }
    }

    private putOffVerdict(now: number): void {
        if (this.graces < MAX_GRACES) {
            this.graces += 1;
            this.judgeFrom = now + WAKE_GRACE_MS;
        }
    }

    private isServerSilent(now: number): boolean {
        const due = this.lookDue !== null && now >= this.lookDue;
        if (due && now - this.lastFrameAt > this.silenceLimitMs) {
            this.silentLooks += 1;
        }
        return this.silentLooks > SILENT_LOOKS;
    }

    /** When the ping next makes a stall, or, in one, a lost connection. */
    private verdictAt({ quietFrom, sentAt }: PingInFlight): number {
        const dueAt =
            this.stall === null
                ? Math.min(quietFrom + STALL_NOTICE_MS, sentAt + GIVE_UP_MS)
                : Math.min(quietFrom + this.quietLimitMs(), sentAt + PING_GIVE_UP_MS);
        return Math.max(dueAt, this.judgeFrom);
    }

    /** How long nothing may be heard before the connection is lost, longer on a link known to answer late. */
    private quietLimitMs(): number {
        return Math.min(Math.max(GIVE_UP_MS, 2 * (this.lastAnswerMs ?? 0)), PING_GIVE_UP_MS);
    }

    /** Report the stall an unanswered ping makes; returns whether it lost the connection. */
    private judge(ping: PingInFlight, now: number): boolean {
        if (this.stall === null && now >= this.verdictAt(ping)) {
            const from = now >= ping.sentAt + GIVE_UP_MS ? ping.sentAt : ping.quietFrom;
            const since = Math.max(from, this.wokeAt);
            this.reportStall({ heardFrom: ping.heardFrom, lateAnswerFrom: null, since });
        }
        return this.stall !== null && now >= this.verdictAt(ping);
    }

    private ping(now: number): void {
        this.lastPingId += 1;
        this.nextPingAt = now + PING_INTERVAL_MS;
        this.pingInFlight = { heardFrom: null, id: this.lastPingId, quietFrom: now, sentAt: now };
        this.send(buildPingMessage(this.lastPingId));
    }

    /** How long the page, awake, has waited for the ping's answer. */
    private waitedMs(ping: PingInFlight, now: number): number {
        return now - Math.max(ping.sentAt, this.wokeAt);
    }

    /** Take the ping in flight off once `message` answers it, returning its round trip, or may refuse it. */
    private settlePing(message: Record<string, unknown>, now: number): number | null {
        const ping = this.pingInFlight;
        const answered = ping !== null && isPong(message) && message[WIRE_KEY.PING_ID] === ping.id;
        if (answered) {
            this.pingInFlight = null;
        } else if (mayRefusePing(message)) {
            this.pingInFlight = null;
            this.nextPingAt = now + PING_INTERVAL_MS;
        }
        return answered ? now - ping.sentAt : null;
    }

    private reportRoundTrip(roundTrip: number | null): void {
        if (roundTrip === null) {
            return;
        }
        this.roundTrips = [...this.roundTrips, roundTrip].slice(-ROUND_TRIP_SAMPLES);
        this.handlers.onRoundTrip(median(this.roundTrips));
    }

    /** The server answered the ping: in time, which ends a stall, or late, which asks again at once. */
    private takeAnswer(ping: PingInFlight, now: number): void {
        this.lastAnswerMs = this.waitedMs(ping, now);
        this.graces = 0;
        if (this.lastAnswerMs <= STALL_NOTICE_MS) {
            this.reportStall(null);
        } else {
            this.noteHeard(now, true);
            this.nextPingAt = now;
        }
        this.armLook(now);
    }

    /** A frame other than the ping's answer: it starts the quiet over, and ends no stall. */
    private hearFrame(now: number): void {
        this.noteHeard(now, false);
        const ping = this.pingInFlight;
        if (ping !== null) {
            const pongDueMs =
                this.lastAnswerMs === null
                    ? FIRST_PONG_DUE_MS
                    : 2 * this.lastAnswerMs + PONG_JITTER_MS;
            const outlivesPong = this.waitedMs(ping, now) >= pongDueMs;
            const heardFrom = ping.heardFrom ?? (outlivesPong ? now : null);
            this.pingInFlight = { ...ping, heardFrom, quietFrom: now };
        }
        this.armLook(now);
    }

    private noteHeard(now: number, lateAnswer: boolean): void {
        const { stall } = this;
        if (stall === null) {
            return;
        }
        const heardFrom = stall.heardFrom ?? now;
        const lateAnswerFrom = stall.lateAnswerFrom ?? (lateAnswer ? now : null);
        if (heardFrom !== stall.heardFrom || lateAnswerFrom !== stall.lateAnswerFrom) {
            this.reportStall({ ...stall, heardFrom, lateAnswerFrom });
        }
    }

    private reportStall(stall: Stall | null): void {
        if (stall !== this.stall) {
            this.stall = stall;
            this.handlers.onStall(stall);
        }
    }

    /** Report the lost connection as a close with the code a browser gives one lost without a close frame. */
    private giveUp(reason: SilenceCloseReason): void {
        this.detach();
        this.ws.onclose = () => this.handlers.onReleased();
        this.handlers.onClose(CLOSE_CODE.ABNORMAL, reason);
    }

    private finish(code: number, reason: string): void {
        this.detach();
        this.handlers.onClose(code, reason);
    }

    private detach(): void {
        this.cancelLook?.();
        this.cancelLook = null;
        this.lookDue = null;
        this.pingInFlight = null;
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onclose = null;
        this.ws.onerror = null;
    }
}
