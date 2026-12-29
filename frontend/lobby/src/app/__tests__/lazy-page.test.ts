import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { lazyPages } from "@/app/lazy-page";
import { SLOW_REQUEST_MS } from "@/connection-notice";

function shownNotice(): string | null {
    return document.querySelector(".connection-notice")?.textContent ?? null;
}

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

it("says that the connection is slow while a page's code hangs, until the player leaves for another page", () => {
    const route = lazyPages(() => new Promise<null>(() => {}))(
        /^\/history$/,
        () => "History",
        () => () => ({ rerender: () => {}, unmount: () => {} }),
    );
    const page = route.mount(document.createElement("main"), {}, new URL("http://test/history"));

    vi.advanceTimersByTime(SLOW_REQUEST_MS);
    expect(shownNotice()).toBe("Slow connection");

    if (typeof page !== "function") {
        page.unmount();
    }
    expect(shownNotice()).toBeNull();
});
