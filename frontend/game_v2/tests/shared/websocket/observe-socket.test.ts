import { encode } from "@msgpack/msgpack";
import { afterEach, assert, beforeEach, describe, expect, it, vi } from "vitest";

import { FOUR_PLAYER } from "@/shared/game-mode";
import { GAME_TYPE, type ObserveAnswer } from "@/shared/protocol";
import { openObserve } from "@/shared/websocket";

class FakeWebSocket extends EventTarget {
    static created: FakeWebSocket[] = [];

    binaryType = "blob";
    closed = false;

    constructor(readonly url: string) {
        super();
        FakeWebSocket.created.push(this);
    }

    close(): void {
        this.closed = true;
    }
}

const MESSAGE = {
    available_in_ms: 0,
    delay_ms: 0,
    ended: false,
    game_type: "hanchan",
    hand_by_hand: true,
    next: 52,
    players: ["East", "South", "West", "North"],
    records: new Uint8Array([129, 1, 2]),
    stickers: [{ age_ms: 40, character: 2, seat: 3, sticker: 4 }],
};

interface Opened {
    readonly answers: ObserveAnswer[];
    readonly losses: boolean[];
    readonly close: () => void;
    readonly fetched: ReturnType<typeof vi.fn>;
}

async function open(response: () => Promise<Response>): Promise<Opened> {
    const fetched = vi.fn(response);
    vi.stubGlobal("fetch", fetched);
    const answers: ObserveAnswer[] = [];
    const losses: boolean[] = [];
    const close = openObserve("g 1", 37, {
        onAnswer: (answer) => answers.push(answer),
        onLost: (gone) => losses.push(gone),
    });
    await vi.waitFor(() => {
        expect(FakeWebSocket.created.length + losses.length).toBeGreaterThan(0);
    });
    return { answers, close, fetched, losses };
}

function addressed(): Promise<Response> {
    return Promise.resolve(Response.json({ ws_url: "ws://game/ws/g1/observe" }));
}

function receive(ws: FakeWebSocket, message: object): void {
    const bytes = encode(message);
    const { buffer } = new Uint8Array(bytes);
    ws.dispatchEvent(new MessageEvent("message", { data: buffer }));
}

describe("openObserve", () => {
    beforeEach(() => {
        FakeWebSocket.created = [];
        vi.stubGlobal("WebSocket", FakeWebSocket);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("opens the socket the lobby names from the cursor given and hands on each message, a game type it does not know as none", async () => {
        const { answers, fetched, losses } = await open(addressed);
        const [ws] = FakeWebSocket.created;
        receive(ws, MESSAGE);
        receive(ws, { ...MESSAGE, game_type: "sanma" });

        expect(fetched).toHaveBeenCalledWith("/api/observe/g%201", expect.anything());
        expect(ws.url).toBe("ws://game/ws/g1/observe?from=37");
        expect(answers[0]).toEqual({
            availableInMs: 0,
            delayMs: 0,
            ended: false,
            gameType: GAME_TYPE.HANCHAN,
            handByHand: true,
            mode: FOUR_PLAYER,
            next: 52,
            players: ["East", "South", "West", "North"],
            records: new Uint8Array([129, 1, 2]),
            stickers: [{ ageMs: 40, character: 2, seat: 3, sticker: 4 }],
        });
        expect(answers[1].gameType).toBeNull();
        expect(losses).toEqual([]);
    });

    it.each([
        { code: 4010, gone: true },
        { code: 1012, gone: false },
        { code: 1006, gone: false },
    ])(
        "reports the game gone only where the server says so: close $code",
        async ({ code, gone }) => {
            const { losses } = await open(addressed);
            const [ws] = FakeWebSocket.created;
            ws.dispatchEvent(new CloseEvent("close", { code }));

            expect(losses).toEqual([gone]);
        },
    );

    it("reports the stream lost when the lobby is out of reach, and once on a message it cannot read, closing the socket", async () => {
        const offline = await open(() => Promise.reject(new TypeError("offline")));
        expect(offline.losses).toEqual([false]);

        vi.spyOn(console, "error").mockImplementation(() => {});
        const broken = await open(addressed);
        const ws = FakeWebSocket.created.at(-1);
        assert(ws !== undefined);
        receive(ws, { next: 3 });

        ws.dispatchEvent(new CloseEvent("close", { code: 1000 }));

        expect(broken.losses).toEqual([false]);
        expect(ws.closed).toBe(true);
    });

    it("opens no socket and reports nothing once closed", async () => {
        const early: boolean[] = [];
        vi.stubGlobal("fetch", vi.fn(addressed));
        openObserve("g1", 0, { onAnswer: () => {}, onLost: (gone) => early.push(gone) })();
        await new Promise((resolve) => {
            setTimeout(resolve, 0);
        });
        expect(FakeWebSocket.created).toEqual([]);

        const { close, losses } = await open(addressed);
        close();

        expect(FakeWebSocket.created[0].closed).toBe(true);
        expect([early, losses]).toEqual([[], []]);
    });
});
