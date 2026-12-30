import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startRetainedPage } from "@/app/start";

const PAGE_META = `
    <meta name="csrf-token" content="token">
    <meta name="ronin-app-version" content="dev">
    <meta name="ronin-release-url" content="">
    <meta name="ronin-current-year" content="2026">
    <meta name="ronin-dev-mode" content="false">`;

const HEADINGS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
    "/man": { en: "Points", ja: "点数" },
    "/man/tournaments": { en: "Taking part", ja: "参加方法" },
    "/man/wall": { en: "Checking the wall", ja: "牌山の確認" },
    "/terms": { en: "Terms of Service", ja: "利用規約" },
};

function headingOf(path: string, lang: string): string {
    return HEADINGS[path]?.[lang] ?? "";
}

function contentOf(path: string, lang: string): string {
    const tabs = `<nav data-manual-tabs>
        <a href="/man">Rules</a><a href="/man/tournaments">Tournaments</a><a href="/man/wall">Wall</a>
    </nav>`;
    return `<div data-browser-notice hidden></div>
        <article>${path.startsWith("/man") ? tabs : ""}<h1>${headingOf(path, lang)}</h1></article>`;
}

function answer(path: string): Promise<Response> {
    if (path === "/api/lobby/session") {
        return Promise.resolve(Response.json({ user: null }));
    }
    const { lang } = document.documentElement;
    const page = `<!DOCTYPE html><html lang="${lang}"><head>
        <meta name="csrf-token" content="reissued-token"><title>${headingOf(path, lang)} · Ronin Beta</title></head>
        <body><nav data-lobby-nav></nav><main>${contentOf(path, lang)}</main><footer data-lobby-footer></footer></body></html>`;
    return Promise.resolve(new Response(page, { headers: { "Content-Type": "text/html" } }));
}

function openEnglishPage(path: string): void {
    history.replaceState(null, "", path);
    document.documentElement.lang = "en";
    document.head.innerHTML = PAGE_META;
    document.title = `${headingOf(path, "en")} · Ronin Beta`;
    document.body.innerHTML = `<nav data-lobby-nav></nav><main>${contentOf(path, "en")}</main><footer data-lobby-footer></footer>`;
}

function shownHeading(): string | null | undefined {
    return document.querySelector("main h1")?.textContent;
}

function clickTab(path: string): void {
    document.querySelector<HTMLAnchorElement>(`[data-manual-tabs] a[href="${path}"]`)?.click();
}

function switchToJapanese(): void {
    document.querySelector<HTMLButtonElement>('nav button[lang="ja"]')?.click();
}

let removeListeners = new AbortController();

beforeEach(() => {
    removeListeners = new AbortController();
    for (const target of [document, window]) {
        const listen = target.addEventListener.bind(target);
        vi.spyOn(target, "addEventListener").mockImplementation(
            (type: string, listener: EventListenerOrEventListenerObject) => {
                listen(type, listener, { signal: removeListeners.signal });
            },
        );
    }
});

afterEach(() => {
    removeListeners.abort();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.head.replaceChildren();
    document.body.replaceChildren();
    document.documentElement.lang = "";
    history.replaceState(null, "", "/");
});

describe("server pages", () => {
    it("replaces the page content, title and CSRF token with the refetched page's on a language switch, keeping the notice", async () => {
        openEnglishPage("/terms");
        const notice = document.querySelector("[data-browser-notice]");
        vi.stubGlobal("fetch", vi.fn(answer));

        startRetainedPage();
        switchToJapanese();

        await vi.waitFor(() => {
            expect(shownHeading()).toBe("利用規約");
        });
        expect({
            csrfToken: document.querySelector('meta[name="csrf-token"]')?.getAttribute("content"),
            title: document.title,
        }).toEqual({ csrfToken: "reissued-token", title: "利用規約 · Ronin Beta" });
        expect(document.querySelectorAll("main article")).toHaveLength(1);
        expect(document.querySelector("main")?.firstElementChild).toBe(notice);
    });

    it("switches the rules' tabs without loading a document, and back by the history", async () => {
        openEnglishPage("/man");
        vi.stubGlobal("fetch", vi.fn(answer));
        startRetainedPage();

        clickTab("/man/wall");

        await vi.waitFor(() => {
            expect(shownHeading()).toBe("Checking the wall");
        });
        expect({ path: location.pathname, title: document.title }).toEqual({
            path: "/man/wall",
            title: "Checking the wall · Ronin Beta",
        });

        history.replaceState(null, "", "/man");
        dispatchEvent(new PopStateEvent("popstate"));

        expect(shownHeading()).toBe("Points");
    });

    it("shows every tab in the new language after a switch, even when a jump to a section interrupts it", async () => {
        openEnglishPage("/man");
        vi.stubGlobal("fetch", vi.fn(answer));
        startRetainedPage();
        clickTab("/man/wall");
        await vi.waitFor(() => {
            expect(shownHeading()).toBe("Checking the wall");
        });

        switchToJapanese();
        dispatchEvent(new PopStateEvent("popstate"));
        await vi.waitFor(() => {
            expect(shownHeading()).toBe("牌山の確認");
        });
        clickTab("/man");

        await vi.waitFor(() => {
            expect(shownHeading()).toBe("点数");
        });
    });

    it("opens a tab as a document when it cannot be loaded", async () => {
        openEnglishPage("/man");
        vi.stubGlobal(
            "fetch",
            vi.fn((path: string) =>
                path === "/man/wall" ? Promise.reject(new TypeError("offline")) : answer(path),
            ),
        );
        vi.spyOn(console, "error").mockImplementation(() => {});
        const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
        startRetainedPage();

        clickTab("/man/wall");

        await vi.waitFor(() => {
            expect(assign).toHaveBeenCalledWith(new URL("/man/wall", location.href).href);
        });
        expect(shownHeading()).toBe("Points");
    });

    it("lets the player leave while a tab is loading, even when leaving fails its request", async () => {
        openEnglishPage("/man");
        const unloading = new Promise((resolve) => {
            window.addEventListener("beforeunload", resolve);
        });
        async function failOnceLeaving(): Promise<Response> {
            await unloading;
            throw new TypeError("aborted by the navigation");
        }
        vi.stubGlobal(
            "fetch",
            vi.fn((path: string) => (path === "/man/wall" ? failOnceLeaving() : answer(path))),
        );
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
        startRetainedPage();
        clickTab("/man/wall");

        dispatchEvent(new Event("beforeunload"));

        await vi.waitFor(() => {
            expect(logged).toHaveBeenCalled();
        });
        await new Promise((resolve) => {
            setTimeout(resolve, 0);
        });
        expect(assign).not.toHaveBeenCalled();
    });
});
