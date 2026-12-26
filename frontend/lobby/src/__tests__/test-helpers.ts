import { onTestFinished, vi } from "vitest";

import { type SocketPage, SocketSession } from "@/socket-session";

export class FakeWebSocket extends EventTarget {
    static latest: FakeWebSocket | null = null;
    close = vi.fn();
    send = vi.fn();

    constructor() {
        super();
        FakeWebSocket.latest = this;
    }

    receive(message: Record<string, unknown>): void {
        this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
    }
}

export function loseConnection(): FakeWebSocket | null {
    const lost = FakeWebSocket.latest;
    lost?.dispatchEvent(new Event("close"));
    return lost;
}

export function buildSession(page: Partial<SocketPage> = {}): SocketSession {
    const session = new SocketSession("ws://test", {
        hasEnded: () => false,
        onMessage: vi.fn(),
        onStatus: vi.fn(),
        restore: vi.fn(),
        ...page,
    });
    onTestFinished(() => session.close());
    return session;
}

export function settled(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}
