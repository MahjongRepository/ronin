import { vi } from "vitest";

export class FakeWebSocket extends EventTarget {
    static latest: FakeWebSocket | null = null;
    close = vi.fn();

    constructor() {
        super();
        FakeWebSocket.latest = this;
    }

    receive(message: Record<string, unknown>): void {
        this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(message) }));
    }
}

export function settled(): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}
