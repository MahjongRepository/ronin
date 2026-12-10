import { afterEach, describe, expect, test, vi } from "vitest";

import { copyAiReviewLog } from "@/games-history";

const LOG_URL = "/api/replays/g1/tenhou.json";
const LOG = '{"ver":2.3,"ref":"g1","log":[]}';

function renderCard(): { button: HTMLButtonElement; status: HTMLElement } {
    document.body.innerHTML = `
        <footer class="games-card-footer">
            <div class="games-meta"><span class="games-copy-status" role="status"></span></div>
            <div class="games-card-actions">
                <button class="games-copy-btn" data-log-url="${LOG_URL}" type="button"></button>
            </div>
        </footer>`;
    const button = document.querySelector<HTMLButtonElement>(".games-copy-btn");
    const status = document.querySelector<HTMLElement>(".games-copy-status");
    if (!button || !status) {
        throw new Error("card did not render");
    }
    button.addEventListener("click", (event) => void copyAiReviewLog(event));
    return { button, status };
}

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

async function copyAndWaitForNotice(button: HTMLButtonElement, status: HTMLElement): Promise<void> {
    button.click();
    await vi.waitFor(() => expect(status.textContent).toBe("Copied"));
}

describe("copyAiReviewLog", () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    test("copies the fetched log text and announces it, clearing the notice afterwards", async () => {
        vi.useFakeTimers();
        const copied: string[] = [];
        stubClipboard((text) => copied.push(text));
        const fetchLog = stubExport(200, LOG);
        const { button, status } = renderCard();

        await copyAndWaitForNotice(button, status);

        expect(fetchLog).toHaveBeenCalledWith(LOG_URL);
        expect(copied).toEqual([LOG]);
        vi.runAllTimers();
        expect(status.textContent).toBe("");
    });

    test("keeps the notice of a repeated copy for its full time", async () => {
        vi.useFakeTimers();
        stubClipboard(() => {});
        stubExport(200, LOG);
        const { button, status } = renderCard();

        await copyAndWaitForNotice(button, status);
        vi.advanceTimersByTime(1500);
        status.textContent = "";
        await copyAndWaitForNotice(button, status);
        vi.advanceTimersByTime(1000);

        expect(status.textContent).toBe("Copied");
    });

    test("announces a failure and copies nothing when the export answers an error", async () => {
        const copied: string[] = [];
        stubClipboard((text) => copied.push(text));
        stubExport(404, "Not Found");
        const { button, status } = renderCard();

        button.click();

        await vi.waitFor(() => expect(status.textContent).toBe("Couldn't copy"));
        expect(status.dataset.outcome).toBe("failed");
        expect(copied).toEqual([]);
    });
});
