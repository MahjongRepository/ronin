import { STALLED_AFTER_MS, fetchTextUnlessStalled } from "@ronin/shared/stalled-download";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PARTS = ["あ", "b", "c"];

function serveInParts(gapMs: number, sentParts: number): void {
    vi.stubGlobal(
        "fetch",
        vi.fn((_url: string, { signal }: { signal: AbortSignal }) => {
            const body = new ReadableStream<Uint8Array>({
                start(controller): void {
                    signal.addEventListener("abort", () => controller.error(signal.reason));
                    for (const [index, part] of PARTS.slice(0, sentParts).entries()) {
                        setTimeout(
                            () => controller.enqueue(new TextEncoder().encode(part)),
                            gapMs * (index + 1),
                        );
                    }
                    if (sentParts === PARTS.length) {
                        setTimeout(() => controller.close(), gapMs * PARTS.length + 1);
                    }
                },
            });
            return Promise.resolve({ body, ok: true, status: 200 });
        }),
    );
}

describe("fetchTextUnlessStalled", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("waits for a slow download as long as it moves", async () => {
        serveInParts(STALLED_AFTER_MS - 1000, PARTS.length);
        const text = fetchTextUnlessStalled("/texts.json");
        await vi.advanceTimersByTimeAsync(STALLED_AFTER_MS * PARTS.length);
        await expect(text).resolves.toBe("あbc");
    });

    it("rejects once a download stops halfway, so the caller can ask again", async () => {
        serveInParts(1000, 1);
        const outcome = expect(fetchTextUnlessStalled("/texts.json")).rejects.toThrow("stalled");
        await vi.advanceTimersByTimeAsync(STALLED_AFTER_MS + 1000);
        await outcome;
    });
});
