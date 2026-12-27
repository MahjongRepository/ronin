import { type Route, interceptLinks, lazyRoute, startRouter } from "@ronin/shared/router";
import { type TemplateResult, html, render } from "lit-html";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PATTERN = /^\/lazy$/;
const OWN = '<script type="module" src="/assets/lobby-old.js"></script>';
const NEWER = '<script type="module" src="/assets/lobby-new.js"></script>';

function failedView(): TemplateResult {
    return html`<p class="route-error">Failed.</p>`;
}

function linksRoot(): HTMLElement {
    const root = document.createElement("div");
    render(
        html`<a href="/rooms/1"><span>Jade Crane</span></a><a href="/rooms/2" target="replay">Replay</a>`,
        root,
    );
    return root;
}

function clickRecordingIntercepts(root: HTMLElement, selectors: readonly string[]): boolean[] {
    const intercepted: boolean[] = [];
    root.addEventListener("click", (event) => {
        intercepted.push(event.defaultPrevented);
        event.preventDefault();
    });
    for (const selector of selectors) {
        root.querySelector(selector)?.dispatchEvent(
            new MouseEvent("click", { bubbles: true, button: 0, cancelable: true }),
        );
    }
    return intercepted;
}

function beginNavigation(): void {
    window.dispatchEvent(new Event("beforeunload"));
}

async function openFailing(
    served: string,
    status: number,
    page: string,
    whileAsking = (): void => {},
): Promise<string> {
    document.body.innerHTML = page;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
    vi.spyOn(window, "fetch").mockImplementation(async (address) => {
        whileAsking();
        return address === location.href
            ? new Response(served, { status })
            : new Response("", { status: 404 });
    });
    const host = document.createElement("div");
    const failed = Promise.reject(new Error("chunk 404"));
    lazyRoute(PATTERN, () => failed, failedView).mount(host, {}, new URL(location.href));
    await vi.waitFor(() => expect(reload.mock.calls.length + host.childElementCount).toBe(1));
    return reload.mock.calls.length === 1 ? "reloaded" : host.textContent;
}

beforeEach(() => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    history.replaceState(null, "", "/");
});

describe("lazyRoute", () => {
    it("draws what stands in for it, and that it failed, again in the page's new language", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.spyOn(window, "fetch").mockRejectedValue(new Error("offline"));
        let language = "en";
        const failures: (() => void)[] = [];
        const host = document.createElement("div");
        const view = lazyRoute(
            PATTERN,
            () =>
                new Promise((_resolve, reject) => {
                    failures.push(() => reject(new Error("chunk 404")));
                }),
            () => html`<p>${language} failed</p>`,
            {
                draw: (target) => render(html`<p>${language} loading</p>`, target),
                nameTab: () => {
                    document.title = `${language} title`;
                },
            },
        ).mount(host, {}, new URL(location.href));

        language = "ru";
        view.rerender();
        expect([document.title, host.textContent]).toEqual(["ru title", "ru loading"]);

        failures[0]?.();
        await vi.waitFor(() => expect(host.textContent).toBe("ru failed"));
        language = "ja";
        view.rerender();
        expect([document.title, host.textContent]).toEqual(["ja title", "ja failed"]);
    });

    it("drops a mount whose route was unmounted before its module loaded", async () => {
        const mount = vi.fn(() => () => {});
        const loaded = Promise.resolve(mount);
        const route = lazyRoute(PATTERN, () => loaded, failedView);

        route.mount(document.createElement("div"), {}, new URL(location.href)).unmount();
        await loaded;

        expect(mount).not.toHaveBeenCalled();
    });

    it("says on the page and the console that a module failed to load or its mount threw", async () => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const failed = Promise.reject(new Error("chunk 404"));
        const throwing = Promise.resolve(() => {
            throw new Error("mount broke");
        });
        const failedHost = document.createElement("div");
        const throwingHost = document.createElement("div");
        const url = new URL(location.href);

        lazyRoute(PATTERN, () => failed, failedView).mount(failedHost, {}, url);
        lazyRoute(PATTERN, () => throwing, failedView).mount(throwingHost, {}, url);
        await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(2));

        expect(
            [failedHost, throwingHost].map(
                (host) => host.querySelector(".route-error")?.textContent,
            ),
        ).toEqual(["Failed.", "Failed."]);
    });

    describe("when its module fails to load", () => {
        afterEach(() => {
            document.body.replaceChildren();
        });

        it.each([
            { outcome: "reloaded", page: OWN, served: NEWER, status: 200, when: "a newer release" },
            { outcome: "Failed.", page: OWN, served: OWN, status: 200, when: "the same release" },
            { outcome: "Failed.", page: OWN, served: "<p>Hi</p>", status: 200, when: "no script" },
            { outcome: "Failed.", page: OWN, served: NEWER, status: 502, when: "an error page" },
            {
                outcome: "Failed.",
                page: `${OWN}<dialog open></dialog>`,
                served: NEWER,
                status: 200,
                when: "a newer release under an open dialog",
            },
        ])("$outcome for $when", async ({ page, served, status, outcome }) => {
            expect(await openFailing(served, status, page)).toBe(outcome);
        });

        it("does not reload over a navigation begun during the check", async () => {
            expect(await openFailing(NEWER, 200, OWN, beginNavigation)).toBe("Failed.");
        });
    });
});

describe("startRouter", () => {
    it("hands a page that loaded late its new addresses in place, as it does one that was there", async () => {
        const update = vi.fn();
        const mount = vi.fn(() => ({ rerender: () => {}, unmount: () => {}, update }));
        const loaded = Promise.resolve(mount);
        history.replaceState(null, "", "/lazy");
        const router = startRouter(
            document.createElement("div"),
            [lazyRoute(PATTERN, () => loaded, failedView)],
            () => {},
        );
        await vi.waitFor(() => expect(mount).toHaveBeenCalledOnce());

        router.navigate("/lazy?hand=123m");

        expect(update).toHaveBeenCalledExactlyOnceWith(new URL("/lazy?hand=123m", location.href));
        expect(mount).toHaveBeenCalledOnce();
    });

    it("hands a route its parameters decoded, and treats a path that does not decode as unmatched", () => {
        const mount = vi.fn<Route["mount"]>(() => () => {});
        const unmatched = vi.fn();
        const routes = [{ mount, pattern: /^\/play\/(?<gameId>[^/]+)$/ }];

        for (const path of ["/play/g%202", "/play/%E0%A4%A"]) {
            history.replaceState(null, "", path);
            startRouter(document.createElement("div"), routes, unmatched);
        }

        expect(mount.mock.calls.map(([, params]) => params)).toEqual([{ gameId: "g 2" }]);
        expect(unmatched).toHaveBeenCalledOnce();
    });

    it("leaves for an unregistered path with a document navigation", () => {
        const assign = vi.spyOn(window.location, "assign").mockImplementation(() => {});
        const replace = vi.spyOn(window.location, "replace").mockImplementation(() => {});
        history.replaceState(null, "", "/games");
        const routes = [{ mount: vi.fn(() => () => {}), pattern: /^\/games$/ }];
        const router = startRouter(document.createElement("div"), routes, vi.fn());

        router.navigate("/terms");
        router.navigate("/privacy", { replace: true });

        expect(assign).toHaveBeenCalledExactlyOnceWith(`${location.origin}/terms`);
        expect(replace).toHaveBeenCalledExactlyOnceWith(`${location.origin}/privacy`);
        expect(location.pathname).toBe("/games");
    });

    it("remounts the route on a navigation that changes only the query", () => {
        const unmount = vi.fn();
        const mount = vi.fn<Route["mount"]>(() => unmount);
        history.replaceState(null, "", "/admin/monitoring");
        const router = startRouter(
            document.createElement("div"),
            [{ mount, pattern: /^\/admin\/monitoring$/ }],
            vi.fn(),
        );

        router.navigate("/admin/monitoring?range=7d");
        const historyLength = history.length;
        router.navigate("/admin/monitoring?range=7d");

        expect(unmount).toHaveBeenCalledTimes(2);
        expect(mount.mock.calls.map((call) => call[2].search)).toEqual([
            "",
            "?range=7d",
            "?range=7d",
        ]);
        expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
        expect(history.length).toBe(historyLength);
    });

    it("hands a view that takes updates its route's new address in place, and remounts on another route", () => {
        const view = { rerender: vi.fn(), unmount: vi.fn(), update: vi.fn<(url: URL) => void>() };
        const mount = vi.fn<Route["mount"]>(() => view);
        const otherMount = vi.fn<Route["mount"]>(() => () => {});
        history.replaceState(null, "", "/games");
        const router = startRouter(
            document.createElement("div"),
            [
                { mount, pattern: /^\/games$/ },
                { mount: otherMount, pattern: /^\/stats$/ },
            ],
            vi.fn(),
        );

        router.navigate("/games?scope=all");
        history.replaceState(null, "", "/games");
        window.dispatchEvent(new PopStateEvent("popstate"));

        expect(mount).toHaveBeenCalledOnce();
        expect(view.update.mock.calls.map(([url]) => url.search)).toEqual(["?scope=all", ""]);
        router.navigate("/stats");
        expect(view.unmount).toHaveBeenCalledOnce();
        expect(otherMount).toHaveBeenCalledOnce();
    });

    it("remounts a view that takes updates when its route's parameters change", () => {
        const view = { rerender: vi.fn(), unmount: vi.fn(), update: vi.fn<(url: URL) => void>() };
        const mount = vi.fn<Route["mount"]>(() => view);
        history.replaceState(null, "", "/players/amy");
        const router = startRouter(
            document.createElement("div"),
            [{ mount, pattern: /^\/players\/(?<name>[^/]+)$/ }],
            vi.fn(),
        );

        router.navigate("/players/bob");

        expect(view.update).not.toHaveBeenCalled();
        expect(mount.mock.calls.map(([, params]) => params)).toEqual([
            { name: "amy" },
            { name: "bob" },
        ]);
    });

    it("leaves the mounted view alone on a claimed pop and resolves an unclaimed one", () => {
        const unmount = vi.fn();
        const mount = vi.fn<Route["mount"]>(() => unmount);
        const claimPop = vi.fn(() => true);
        history.replaceState(null, "", "/settings");
        startRouter(
            document.createElement("div"),
            [{ mount, pattern: /^\/settings$/ }],
            vi.fn(),
            claimPop,
        );

        window.dispatchEvent(new PopStateEvent("popstate"));
        expect(unmount).not.toHaveBeenCalled();
        expect(mount).toHaveBeenCalledOnce();

        claimPop.mockReturnValue(false);
        window.dispatchEvent(new PopStateEvent("popstate"));
        expect(unmount).toHaveBeenCalledOnce();
        expect(mount).toHaveBeenCalledTimes(2);
    });

    it("redraws the mounted view in place on rerender", () => {
        const view = { rerender: vi.fn(), unmount: vi.fn() };
        const mount = vi.fn<Route["mount"]>(() => view);
        history.replaceState(null, "", "/settings");
        const router = startRouter(
            document.createElement("div"),
            [{ mount, pattern: /^\/settings$/ }],
            vi.fn(),
        );

        router.rerender();

        expect(view.rerender).toHaveBeenCalledOnce();
        expect(view.unmount).not.toHaveBeenCalled();
        expect(mount).toHaveBeenCalledOnce();
    });
});

describe("interceptLinks", () => {
    it("navigates in place on a plain click inside a registered link and leaves a named-target link to the browser", () => {
        history.replaceState(null, "", "/");
        const mount = vi.fn<Route["mount"]>(() => () => {});
        const routes = [{ mount, pattern: /^\/(?:rooms\/\d+)?$/ }];
        const root = linksRoot();
        interceptLinks(startRouter(document.createElement("div"), routes, vi.fn()), routes, root);

        expect(clickRecordingIntercepts(root, ["span", "[target]"])).toEqual([true, false]);
        expect(location.pathname).toBe("/rooms/1");
        expect(mount).toHaveBeenCalledTimes(2);
    });
});
