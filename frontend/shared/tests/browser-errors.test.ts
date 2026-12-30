import type * as BrowserErrors from "@ronin/shared/browser-errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function thrownIn(script: string, message: string): Error {
    const error = new Error(message);
    error.stack = `Error: ${message}\n    at draw (${script}:1:2)`;
    return error;
}

async function watchedPage(): Promise<typeof BrowserErrors> {
    const page = await import("@ronin/shared/browser-errors");
    page.watchBrowserErrors("lobby");
    return page;
}

describe("browser error reports", () => {
    let reports: Record<string, string>[] = [];

    beforeEach(() => {
        reports = [];
        vi.stubGlobal(
            "fetch",
            vi.fn((_url: string, { body }: { body: string }) => {
                reports.push(JSON.parse(body) as Record<string, string>);
                return Promise.reject(new Error("offline"));
            }),
        );
        vi.resetModules();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("stops after a few, however often a page fails", async () => {
        const { REPORTS_PER_PAGE, reportBrowserError } = await watchedPage();
        for (let count = 0; count < REPORTS_PER_PAGE * 3; count += 1) {
            reportBrowserError("game_failed", new Error("the same"));
            reportBrowserError("game_failed", new Error(`failure ${count}`));
        }
        expect(reports).toHaveLength(REPORTS_PER_PAGE);
    });

    it("leaves out a browser extension's errors and the private part of an address", async () => {
        await watchedPage();
        const own = `${window.location.origin}/assets/a.js`;
        window.dispatchEvent(
            new ErrorEvent("error", { error: thrownIn("chrome-extension://abc/x.js", "theirs") }),
        );
        window.dispatchEvent(
            new ErrorEvent("error", {
                error: thrownIn(own, "https://ronin.test/reset-password#token=secret failed"),
            }),
        );
        expect(reports).toHaveLength(1);
        expect(reports[0]?.stack).toContain("at draw (a.js:1:2)");
        expect(JSON.stringify(reports)).not.toContain("secret");
    });
});
