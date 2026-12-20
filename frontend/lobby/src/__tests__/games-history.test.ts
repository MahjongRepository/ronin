import { afterEach, describe, expect, test, vi } from "vitest";

import { copyAiReviewLog } from "@/games-history";

const LOG_URL = "/api/replays/g1/tenhou.json";
const LOG = '{"ver":2.3,"ref":"g1","log":[]}';

class FakeClipboardItem {
    readonly items: Record<string, Promise<Blob>>;

    constructor(items: Record<string, Promise<Blob>>) {
        this.items = items;
    }
}

function stubClipboard(store: (text: string) => void): void {
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    async function write([item]: FakeClipboardItem[]): Promise<void> {
        const blob = await item?.items["text/plain"];
        store((await blob?.text()) ?? "");
    }
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write } });
}

function stubExport(status: number, body: string): ReturnType<typeof vi.fn> {
    const fetchLog = vi.fn(async () => new Response(body, { status }));
    vi.stubGlobal("fetch", fetchLog);
    return fetchLog;
}

describe("copyAiReviewLog", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    test("copies the fetched log text", async () => {
        const copied: string[] = [];
        stubClipboard((text) => copied.push(text));
        const fetchLog = stubExport(200, LOG);

        expect(await copyAiReviewLog(LOG_URL)).toBe("copied");
        expect(fetchLog).toHaveBeenCalledWith(LOG_URL);
        expect(copied).toEqual([LOG]);
    });

    test("reports a failure and copies nothing when the export answers an error", async () => {
        const copied: string[] = [];
        stubClipboard((text) => copied.push(text));
        stubExport(404, "Not Found");
        vi.spyOn(console, "error").mockImplementation(() => {});

        expect(await copyAiReviewLog(LOG_URL)).toBe("failed");
        expect(copied).toEqual([]);
    });
});
