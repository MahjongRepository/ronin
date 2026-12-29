import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { LobbySocket } from "@/lobby-socket";

class FakeWebSocket extends EventTarget {
    static readonly OPEN = 1;
    static instances: FakeWebSocket[] = [];
    readyState = 0;
    send = vi.fn();
    close = vi.fn();

    constructor() {
        super();
        FakeWebSocket.instances.push(this);
    }
}

function openedSocket(index = 0): FakeWebSocket {
    const ws = FakeWebSocket.instances[index];
    if (ws === undefined) {
        throw new Error(`socket ${index} was not opened`);
    }
    return ws;
}

describe("LobbySocket", () => {
    beforeEach(() => {
        FakeWebSocket.instances = [];
        vi.stubGlobal("WebSocket", FakeWebSocket);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    test("keeps the error status when the close that follows an error arrives", () => {
        const statuses: string[] = [];
        const socket = new LobbySocket(vi.fn(), (status) => statuses.push(status), vi.fn());
        socket.connect("ws://test");
        const ws = openedSocket();

        ws.dispatchEvent(new Event("error"));
        ws.dispatchEvent(new Event("close"));

        expect(statuses).toEqual(["error"]);
    });

    test("reports whether a message was sent", () => {
        const socket = new LobbySocket(vi.fn(), vi.fn(), vi.fn());
        expect(socket.send({ type: "chat" })).toBe(false);

        socket.connect("ws://test");
        const ws = openedSocket();
        ws.readyState = FakeWebSocket.OPEN;
        expect(socket.send({ type: "chat" })).toBe(true);

        ws.dispatchEvent(new Event("close"));
        expect(socket.send({ type: "chat" })).toBe(false);
        expect(ws.send).toHaveBeenCalledTimes(1);
    });

    test("closes a socket it replaces with 4100, so the server holds the seat, and a left one with 1000", () => {
        const socket = new LobbySocket(vi.fn(), vi.fn(), vi.fn());
        socket.connect("ws://test");
        socket.connect("ws://test");
        socket.disconnect();

        expect(openedSocket(0).close).toHaveBeenCalledWith(4100);
        expect(openedSocket(1).close).toHaveBeenCalledWith(1000);
    });

    test.each(["not json", "[]", "1", "null"])("drops the frame %s", (data) => {
        vi.spyOn(console, "error").mockReturnValue();
        const onMessage = vi.fn();
        const socket = new LobbySocket(onMessage, vi.fn(), vi.fn());
        socket.connect("ws://test");
        const ws = openedSocket();

        ws.dispatchEvent(new MessageEvent("message", { data }));

        expect(onMessage).not.toHaveBeenCalled();
    });

    test("lets a handler's own error escape, without reporting it as a server message", () => {
        const failure = new Error("handler bug");
        const received: unknown[] = [];
        const socket = new LobbySocket(
            (message) => {
                received.push(message);
                throw failure;
            },
            vi.fn(),
            vi.fn(),
        );
        socket.connect("ws://test");
        const ws = openedSocket();

        expect(() =>
            ws.dispatchEvent(new MessageEvent("message", { data: '{"type":"chat"}' })),
        ).toThrow(failure);
        expect(received).toEqual([{ type: "chat" }]);
    });
});
