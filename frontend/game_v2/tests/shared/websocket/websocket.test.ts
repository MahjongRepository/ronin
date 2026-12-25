import { encode } from "@msgpack/msgpack";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ManualClock, steadyClockOn } from "#tests/fixtures/clock";
import { type Clock } from "@/shared/clock";
import {
    SESSION_ERROR_CODE,
    SESSION_MESSAGE_TYPE,
    WIRE_KEY,
    buildPingMessage,
    decodeWireMessage,
    encodeWireMessage,
} from "@/shared/protocol";
import {
    GIVE_UP_MS,
    GameSocket,
    PING_GIVE_UP_MS,
    PING_INTERVAL_MS,
    STALL_NOTICE_MS,
    type SocketHandlers,
    type Stall,
} from "@/shared/websocket/websocket";

class FakeWebSocket {
    static readonly OPEN = 1;
    static created: FakeWebSocket[] = [];

    binaryType = "blob";
    readyState = 0;
    closed = false;
    answersPings = false;
    sent: Uint8Array[] = [];
    onopen: ((event: Event) => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onclose: ((event: CloseEvent) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;

    constructor(readonly url: string) {
        FakeWebSocket.created.push(this);
    }

    open(): void {
        this.readyState = FakeWebSocket.OPEN;
        this.onopen?.(new Event("open"));
    }

    receiveFrame(data: unknown = new ArrayBuffer(0)): void {
        this.onmessage?.(new MessageEvent("message", { data }));
    }

    fail(): void {
        this.onerror?.(new Event("error"));
    }

    send(data: Uint8Array): void {
        this.sent.push(data);
        if (this.answersPings) {
            receivePong(this);
        }
    }

    close(): void {
        this.closed = true;
    }
}

let socket: GameSocket | null = null;

function connectedSocket(
    closes: [number, string][],
    handlers: Partial<SocketHandlers> = {},
    clock: Clock = steadyClockOn(new ManualClock()),
): FakeWebSocket {
    socket = new GameSocket(
        "ws://game/ws/g1",
        {
            onClose: (code, reason) => closes.push([code, reason]),
            onError: () => {},
            onMessage: () => {},
            onOpen: () => {},
            onReleased: () => {},
            onRoundTrip: () => {},
            onStall: () => {},
            onUndecodableFrame: () => {},
            ...handlers,
        },
        clock,
    );
    const [ws] = FakeWebSocket.created;
    ws.open();
    return ws;
}

/** A socket on a hand-moved clock, open at time 0. */
function socketOnClock(): {
    closes: [number, string][];
    clock: ManualClock;
    ws: FakeWebSocket;
} {
    const clock = new ManualClock();
    const closes: [number, string][] = [];
    const ws = connectedSocket(closes, {}, steadyClockOn(clock));
    ws.answersPings = true;
    receivePong(ws);
    return { clock, closes, ws };
}

const HOUR_MS = 3_600_000;

describe("GameSocket silence watchdog", () => {
    beforeEach(() => {
        FakeWebSocket.created = [];
        vi.stubGlobal("WebSocket", FakeWebSocket);
    });

    afterEach(() => {
        socket?.disconnect();
        socket = null;
        vi.unstubAllGlobals();
    });

    it("keeps a socket that hears from the server within the limit, reports a longer silence as a close, and never reconnects itself", () => {
        const { clock, closes, ws } = socketOnClock();

        advanceInSteps(clock, 60_000);
        ws.receiveFrame();
        advanceInSteps(clock, 150_000);
        expect(closes).toEqual([]);

        advanceInSteps(clock, 155_000);
        expect(closes).toEqual([[1006, "server_silent"]]);

        clock.advanceTo(275_000);
        expect(FakeWebSocket.created).toHaveLength(1);
        expect(closes).toHaveLength(1);
    });

    it("waits out the silence limit the client sets, so a longer time control's turn is never taken for a lost connection", () => {
        const { clock, closes } = socketOnClock();
        socket?.setSilenceLimit(150_000);

        advanceInSteps(clock, 150_000);
        expect(closes).toEqual([]);

        advanceInSteps(clock, 155_000);
        expect(closes).toEqual([[1006, "server_silent"]]);
    });

    it.each([
        ["elapsed time ran through it", (clock: ManualClock) => clock.advanceTo(120_000)],
        [
            "elapsed time paused, as a forward wall step looks",
            (clock: ManualClock) => clock.stepWall(120_000),
        ],
    ])(
        "gives a device that wakes from a long sleep a moment to read what waited, then reports the close (%s)",
        (_sleep, sleep) => {
            for (const heard of [true, false]) {
                FakeWebSocket.created = [];
                const { clock, closes, ws } = socketOnClock();
                sleep(clock);
                const wokeAt = clock.elapsedNow();
                advanceInSteps(clock, wokeAt + 2000);
                expect(closes).toEqual([]);

                if (heard) {
                    ws.receiveFrame();
                }
                advanceInSteps(clock, wokeAt + 5000);
                expect(closes).toEqual(heard ? [] : [[1006, "server_silent"]]);
                socket?.disconnect();
            }
        },
    );

    it("reports a silence past the limit even after the wall clock stepped back an hour", () => {
        const { clock, closes } = socketOnClock();
        clock.stepWall(-HOUR_MS);

        advanceInSteps(clock, 90_000);
        expect(closes).toEqual([]);

        advanceInSteps(clock, 95_000);
        expect(closes).toEqual([[1006, "server_silent"]]);
    });

    it("keeps a socket that hears from the server when the wall clock steps back an hour and is set right again", () => {
        const { clock, closes, ws } = socketOnClock();
        clock.stepWall(-HOUR_MS);
        clock.advanceTo(5000);
        ws.receiveFrame();

        clock.stepWall(HOUR_MS);
        clock.advanceTo(10_000);
        expect(closes).toEqual([]);
    });
});

describe("GameSocket frames", () => {
    beforeEach(() => {
        FakeWebSocket.created = [];
        vi.stubGlobal("WebSocket", FakeWebSocket);
    });

    afterEach(() => {
        socket?.disconnect();
        socket = null;
        vi.unstubAllGlobals();
    });

    it("reports a frame that decodes into no message as undecodable, apart from the browser's socket error", () => {
        const reports: string[] = [];
        const ws = connectedSocket([], {
            onError: (detail) => reports.push(`error: ${detail}`),
            onMessage: (message) => reports.push(`message: ${JSON.stringify(message)}`),
            onUndecodableFrame: (detail) => reports.push(`undecodable: ${detail}`),
        });

        ws.receiveFrame("text");
        ws.receiveFrame(new Uint8Array([193]).buffer);
        ws.receiveFrame(new Uint8Array(encode([1, 2])).buffer);
        ws.receiveFrame(new Uint8Array(encode({ [WIRE_KEY.EVENT_TYPE]: 1 })).buffer);
        ws.receiveFrame(encodeWireMessage({ [WIRE_KEY.EVENT_TYPE]: 1 }).buffer);
        ws.fail();
        expect(reports).toEqual([
            "undecodable: Received a non-binary frame",
            "undecodable: Failed to decode a MessagePack frame",
            "undecodable: Failed to decode a MessagePack frame",
            "undecodable: Failed to decode a MessagePack frame",
            `message: ${JSON.stringify({ [WIRE_KEY.EVENT_TYPE]: 1 })}`,
            "error: WebSocket error",
        ]);
    });
});

describe("GameSocket pings", () => {
    beforeEach(() => {
        FakeWebSocket.created = [];
        vi.stubGlobal("WebSocket", FakeWebSocket);
    });

    afterEach(() => {
        socket?.disconnect();
        socket = null;
        vi.unstubAllGlobals();
    });

    it("reports the lower median of its latest five round trips after each pong, keeping the pongs from its messages", () => {
        const { clock, messages, roundTrips, ws } = pingingSocket();

        answerPings(clock, ws, [10, 10, 10, 10, 1000, 1000, 1000, 1000]);

        expect(roundTrips).toEqual([10, 10, 10, 10, 10, 10, 1000, 1000]);
        expect(messages).toEqual([]);
    });

    it("pings on open, sends no ping while one is unanswered, and stops once disconnected", () => {
        const { clock, ws } = pingingSocket();

        advanceInSteps(clock, PING_INTERVAL_MS * 2);
        expect(ws.sent).toHaveLength(1);
        expect(decodeWireMessage(ws.sent[0])).toEqual(buildPingMessage(1));

        receivePong(ws);
        advanceInSteps(clock, PING_INTERVAL_MS * 3);
        expect(ws.sent).toHaveLength(2);

        socket?.disconnect();
        clock.advanceTo(PING_INTERVAL_MS * 12);
        expect(ws.sent).toHaveLength(2);
    });

    it("never credits a late pong to a later ping, so a bad connection does not read as a fast one", () => {
        const { clock, roundTrips, ws } = pingingSocket();
        ws.receiveFrame(rateLimited());
        advanceInSteps(clock, PING_INTERVAL_MS + 10);
        expect(ws.sent).toHaveLength(2);

        receivePong(ws, 1);
        expect(roundTrips).toEqual([]);

        clock.advanceTo(PING_INTERVAL_MS + 900);
        receivePong(ws, 2);
        expect(roundTrips).toEqual([900]);
    });

    it("gives up a connection 8 s into an unanswered ping with nothing heard, whatever a long turn's silence limit, leaving it open and telling only that it closed after all", () => {
        const { clock, closes, released, ws } = pingingSocket();
        socket?.setSilenceLimit(625_000);
        advanceInSteps(clock, 5000);
        ws.receiveFrame();

        advanceInSteps(clock, 5000 + GIVE_UP_MS - 10);
        expect(closes).toEqual([]);

        clock.advanceTo(5000 + GIVE_UP_MS);
        expect(released).toEqual([]);
        ws.onclose?.(new CloseEvent("close", { code: 4002 }));
        expect(closes).toEqual([[1006, "pings_unanswered"]]);
        expect(released).toEqual(["released"]);

        expect(ws.closed).toBe(false);
        socket?.disconnect();
        expect(ws.closed).toBe(true);
    });

    it("keeps a connection through a long turn while its pings are answered or refused by the rate limit", () => {
        const { clock, closes, ws } = pingingSocket();
        socket?.setSilenceLimit(625_000);

        for (let at = 0; at < 60_000; at += PING_INTERVAL_MS) {
            clock.advanceTo(at);
            clock.advanceTo(at + 10);
            if (at < 30_000) {
                receivePong(ws);
            } else {
                ws.receiveFrame(rateLimited());
            }
        }

        expect(closes).toEqual([]);
    });

    it("gives up a ping that stays unanswered for 16 s while other frames still arrive", () => {
        const { clock, closes, ws } = pingingSocket();

        for (let at = 1000; at < PING_GIVE_UP_MS; at += 1000) {
            advanceInSteps(clock, at);
            ws.receiveFrame();
        }
        expect(closes).toEqual([]);

        advanceInSteps(clock, PING_GIVE_UP_MS);
        expect(closes).toEqual([[1006, "pings_unanswered"]]);
    });

    it("gives the pong queued over a suspension its moment even after an earlier late timer had its own, but not for ever", () => {
        const { clock, closes, ws } = pingingSocket();
        clock.advanceTo(3350);
        clock.advanceTo(4350);
        clock.advanceTo(12_000);
        expect(closes).toEqual([]);
        receivePong(ws);
        advanceInSteps(clock, 14_000);
        expect(ws.sent).toHaveLength(2);

        for (let at = 20_000; at <= 80_000; at += 20_000) {
            clock.advanceTo(at);
        }
        expect(closes).toEqual([[1006, "pings_unanswered"]]);
    });

    it("gives a page that returns just before the end a moment to read its pong", () => {
        const { clock, closes, ws } = pingingSocket();
        advanceInSteps(clock, GIVE_UP_MS - 20);

        socket?.probe();
        advanceInSteps(clock, GIVE_UP_MS + 2900);
        expect(closes).toEqual([]);
        receivePong(ws);
        advanceInSteps(clock, GIVE_UP_MS + 5000);
        expect(closes).toEqual([]);
    });

    it("keeps the pong of a page suspended after its browser came online and into view in one go", () => {
        const { clock, closes, ws } = pingingSocket();
        advanceInSteps(clock, 7900);
        socket?.probe();
        advanceInSteps(clock, 7950);
        socket?.probe();
        advanceInSteps(clock, 9200);

        clock.advanceTo(13_000);
        receivePong(ws);
        advanceInSteps(clock, 14_000);
        expect(closes).toEqual([]);
    });

    it("gives a device that wakes a moment to read a pong queued over its sleep before giving the connection up", () => {
        const { clock, closes, ws } = pingingSocket();
        socket?.setSilenceLimit(625_000);

        clock.stepWall(120_000);
        advanceInSteps(clock, 3900);
        expect(closes).toEqual([]);
        receivePong(ws);
        advanceInSteps(clock, PING_INTERVAL_MS * 4);
        expect(closes).toEqual([]);

        clock.stepWall(120_000);
        advanceInSteps(clock, PING_INTERVAL_MS * 4 + 4010);
        expect(closes).toEqual([[1006, "pings_unanswered"]]);
    });

    it("pings at once when asked to probe, without putting off the end of a ping already unanswered", () => {
        const { clock, closes, ws } = pingingSocket();
        socket?.setSilenceLimit(625_000);
        advanceInSteps(clock, 100);
        receivePong(ws);

        socket?.probe();
        expect(ws.sent).toHaveLength(2);
        advanceInSteps(clock, 4000);
        socket?.probe();
        expect(ws.sent).toHaveLength(2);

        advanceInSteps(clock, 100 + GIVE_UP_MS);
        expect(closes).toEqual([[1006, "pings_unanswered"]]);
    });

    it("reports a server that answers its pings but sends nothing else past the silence limit as silent", () => {
        const { clock, closes, ws } = pingingSocket();
        socket?.setSilenceLimit(2 * PING_INTERVAL_MS);

        ws.answersPings = true;
        receivePong(ws);
        advanceInSteps(clock, 4 * PING_INTERVAL_MS);

        expect(closes).toEqual([[1006, "server_silent"]]);
    });
});

describe("GameSocket stall", () => {
    beforeEach(() => {
        FakeWebSocket.created = [];
        vi.stubGlobal("WebSocket", FakeWebSocket);
    });

    afterEach(() => {
        socket?.disconnect();
        socket = null;
        vi.unstubAllGlobals();
    });

    function stallingSocket(): {
        clock: ManualClock;
        stalls: (number | null)[];
        reported: (Stall | null)[];
        ws: FakeWebSocket;
    } {
        const clock = new ManualClock();
        const reported: (Stall | null)[] = [];
        const stalls: (number | null)[] = [];
        const ws = connectedSocket(
            [],
            {
                onStall: (stall) => {
                    reported.push(stall);
                    stalls.push(stall?.since ?? null);
                },
            },
            steadyClockOn(clock),
        );
        return { clock, reported, stalls, ws };
    }

    it("reports a stall and since when once a ping goes unanswered with nothing heard for its limit, and none once disconnected", () => {
        const { clock, stalls, ws } = stallingSocket();

        advanceInSteps(clock, STALL_NOTICE_MS - 1);
        expect(stalls).toEqual([]);
        clock.advanceTo(STALL_NOTICE_MS);
        expect(stalls).toEqual([0]);

        socket?.disconnect();
        clock.advanceTo(PING_INTERVAL_MS * 10);
        expect(stalls).toEqual([0]);
        expect(ws.sent).toHaveLength(1);
    });

    it("ends a stall one round trip after a late pong on a link that recovered, by asking again at once", () => {
        const { clock, reported, ws } = stallingSocket();
        advanceInSteps(clock, 5000);
        expect(ws.sent).toHaveLength(1);

        receivePong(ws);
        clock.advanceTo(5000);
        expect(ws.sent).toHaveLength(2);
        expect(reported.at(-1)).toEqual({ heardFrom: 5000, lateAnswerFrom: 5000, since: 0 });
        clock.advanceTo(5050);
        receivePong(ws);

        expect(reported.at(-1)).toBeNull();
    });

    it("keeps the stall steady, and the connection, on a slow link that answers every ping late", () => {
        const { clock, reported, ws } = stallingSocket();
        for (const [index, answeredAt] of [5000, 10_000, 19_000, 24_000].entries()) {
            advanceInSteps(clock, answeredAt);
            receivePong(ws, index + 1);
        }
        clock.advanceTo(24_000);

        expect(ws.sent).toHaveLength(5);
        expect(reported.every((stall) => stall?.since === 0)).toBe(true);
        expect(ws.onclose).not.toBeNull();
    });

    it("keeps the stall through every frame but a pong while only what the page sends is stuck", () => {
        const { clock, reported, ws } = stallingSocket();
        advanceInSteps(clock, 4000);
        ws.receiveFrame();
        advanceInSteps(clock, 9000);
        ws.receiveFrame();

        expect(reported).toEqual([
            { heardFrom: null, lateAnswerFrom: null, since: 0 },
            { heardFrom: 4000, lateAnswerFrom: null, since: 0 },
        ]);
    });

    it("tells the frames that came after an unanswered ping's pong was due from those already on their way", () => {
        const heardFrom = [1300, 900].map((lastFrameAt) => {
            const { clock, reported, ws } = stallingSocket();
            clock.advanceTo(100);
            receivePong(ws);
            advanceInSteps(clock, PING_INTERVAL_MS + 440);
            ws.receiveFrame();
            advanceInSteps(clock, PING_INTERVAL_MS + lastFrameAt);
            if (lastFrameAt > 1000) {
                ws.receiveFrame();
            }
            advanceInSteps(clock, PING_INTERVAL_MS + 6000);
            socket?.disconnect();
            FakeWebSocket.created = [];
            return reported[0]?.heardFrom;
        });

        expect(heardFrom).toEqual([PING_INTERVAL_MS + 1300, null]);
    });

    it("starts no stall from a ping the server refused for its rate limit, only from the next one it sends", () => {
        const { clock, stalls, ws } = stallingSocket();

        clock.advanceTo(100);
        ws.receiveFrame(rateLimited());
        advanceInSteps(clock, 100 + PING_INTERVAL_MS + STALL_NOTICE_MS - 10);
        expect(stalls).toEqual([]);

        clock.advanceTo(100 + PING_INTERVAL_MS + STALL_NOTICE_MS);
        expect(stalls).toEqual([100 + PING_INTERVAL_MS]);
    });

    it("ends no standing stall on a rate limit's refusal, only on the next ping's answer", () => {
        const { clock, stalls, ws } = stallingSocket();
        advanceInSteps(clock, STALL_NOTICE_MS);
        ws.receiveFrame(rateLimited());
        expect(stalls.at(-1)).toBe(0);

        advanceInSteps(clock, STALL_NOTICE_MS + PING_INTERVAL_MS);
        receivePong(ws);
        expect(stalls.at(-1)).toBeNull();
    });

    it("lets the frames queued over a device's sleep arrive before the silence counts as a stall, and leaves the sleep out of it", () => {
        const { clock, stalls, ws } = stallingSocket();

        clock.advanceTo(20_000);
        clock.advanceTo(20_500);
        receivePong(ws);
        clock.advanceTo(21_500);
        expect(stalls).toEqual([]);

        advanceInSteps(clock, 22_000);
        clock.advanceTo(60_000);
        advanceInSteps(clock, 60_000 + STALL_NOTICE_MS - 10);
        expect(stalls).toEqual([]);
        clock.advanceTo(60_000 + STALL_NOTICE_MS);
        expect(stalls).toEqual([60_000]);
    });

    it("counts a stall from the wake after a sleep that came once it was reported", () => {
        const { clock, stalls, ws } = stallingSocket();
        advanceInSteps(clock, 4000);
        expect(stalls).toEqual([0]);

        clock.stepWall(120_000);
        ws.receiveFrame();

        expect(stalls.at(-1)).toBe(124_000);
    });

    it("reports a ping unanswered for 8 s though other frames kept arriving", () => {
        const { clock, stalls, ws } = stallingSocket();
        for (let at = 2000; at < 14_000; at += 2000) {
            advanceInSteps(clock, at);
            ws.receiveFrame();
        }

        expect(stalls[0]).toBe(0);
        expect(stalls.at(-1)).toBe(0);
    });
});

function pingingSocket(): {
    clock: ManualClock;
    closes: [number, string][];
    messages: Record<string, unknown>[];
    released: string[];
    roundTrips: number[];
    ws: FakeWebSocket;
} {
    const clock = new ManualClock();
    const closes: [number, string][] = [];
    const roundTrips: number[] = [];
    const messages: Record<string, unknown>[] = [];
    const released: string[] = [];
    const ws = connectedSocket(
        closes,
        {
            onMessage: (message) => messages.push(message),
            onReleased: () => released.push("released"),
            onRoundTrip: (roundTripMs) => roundTrips.push(roundTripMs),
        },
        steadyClockOn(clock),
    );
    return { clock, closes, messages, released, roundTrips, ws };
}

function advanceInSteps(clock: ManualClock, until: number): void {
    for (let at = clock.elapsedNow() + 10; at < until; at += 10) {
        clock.advanceTo(at);
    }
    clock.advanceTo(until);
}

function receivePong(ws: FakeWebSocket, pingId = ws.sent.length): void {
    ws.receiveFrame(
        encodeWireMessage({
            [WIRE_KEY.PING_ID]: pingId,
            [WIRE_KEY.SESSION_TYPE]: SESSION_MESSAGE_TYPE.PONG,
        }).buffer,
    );
}

function rateLimited(): ArrayBuffer {
    return encodeWireMessage({
        [WIRE_KEY.SESSION_ERROR_CODE]: SESSION_ERROR_CODE.RATE_LIMITED,
        [WIRE_KEY.SESSION_TYPE]: SESSION_MESSAGE_TYPE.ERROR,
    }).buffer;
}

/** Answer the pings the socket sends from its open on, one per interval, each after its own round trip. */
function answerPings(clock: ManualClock, ws: FakeWebSocket, roundTrips: readonly number[]): void {
    for (const [index, roundTrip] of roundTrips.entries()) {
        clock.advanceTo(index * PING_INTERVAL_MS);
        clock.advanceTo(index * PING_INTERVAL_MS + roundTrip);
        receivePong(ws);
    }
}
