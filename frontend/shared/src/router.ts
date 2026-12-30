import { type TemplateResult, render } from "lit-html";

import { reportBrowserError } from "./browser-errors";
import { dialogIsOpen, servedRelease } from "./replaced-release";

/** Undo a route's mount: cancel its timers, IO and listeners. */
export type Unmount = () => void;

export interface MountedView {
    readonly rerender: () => void;
    readonly unmount: Unmount;
    /** Take a new address of the same route and parameters in place, keeping what the view shows, instead of a remount. */
    readonly update?: (url: URL) => void;
    readonly leavingGivesUpSeat?: () => boolean;
}

export type Mount = (
    host: HTMLElement,
    params: Record<string, string>,
    url: URL,
) => Unmount | MountedView;

export interface Route {
    readonly pattern: RegExp;
    readonly mount: Mount;
}

export interface ViewRoute extends Route {
    readonly mount: (...args: Parameters<Mount>) => MountedView;
}

export interface NavigateOptions {
    readonly replace?: boolean;
}

export interface Router {
    readonly leavingGivesUpSeat: () => boolean;
    readonly navigate: (url: string, options?: NavigateOptions) => void;
    readonly rerender: () => void;
}

/** A mount that renders a template once and owns nothing to undo. */
export function staticMount(view: () => TemplateResult): Mount {
    return (host) => {
        render(view(), host);
        return () => {};
    };
}

function asMountedView(mounted: Unmount | MountedView): MountedView {
    return typeof mounted === "function" ? { rerender: () => {}, unmount: mounted } : mounted;
}

/** What stands in for a page whose module is still loading; the tab keeps the name when the load fails. */
export interface LoadingPage {
    readonly draw: (host: HTMLElement, params: Record<string, string>, url: URL) => void;
    readonly nameTab: (params: Record<string, string>) => void;
    /** Told that a load begins; what it answers is called once the load settles or the page is left. */
    readonly watch?: () => () => void;
}

/**
 * A route whose mount loads with its module on first use, so its code and styles ship in a chunk of their own. An
 * unmount before the load settles drops it. A load that fails or a mount that throws says so on the console and, unless
 * the route was unmounted meanwhile, reloads a tab left open since an older release or says so on the page. An open
 * dialog may hold unsaved input, so it keeps the tab from reloading, and so does a navigation that began meanwhile.
 */
export function lazyRoute(
    pattern: RegExp,
    load: () => Promise<Mount>,
    failed: () => TemplateResult,
    loading?: LoadingPage,
): ViewRoute {
    return {
        mount(host, params, url) {
            let mounted: MountedView | null = null;
            let disposed = false;
            let saysFailed = false;
            const stopWatching = loading?.watch?.();
            async function mountLoaded(): Promise<void> {
                const mount = await load().finally(() => stopWatching?.());
                if (!disposed) {
                    mounted = asMountedView(mount(host, params, url));
                }
            }
            async function reloadOrSayFailed(error: unknown): Promise<void> {
                let leaving = false;
                function markLeaving(): void {
                    leaving = true;
                }
                window.addEventListener("beforeunload", markLeaving);
                const release = await servedRelease();
                window.removeEventListener("beforeunload", markLeaving);
                if (disposed) {
                    return;
                }
                if (release === "newer" && !leaving && !dialogIsOpen()) {
                    window.location.reload();
                    return;
                }
                saysFailed = true;
                reportBrowserError("page_failed", error);
                render(failed(), host);
            }
            loading?.nameTab(params);
            loading?.draw(host, params, url);
            mountLoaded().catch((error: unknown) => {
                if (disposed) {
                    return;
                }
                const detail = error instanceof Error ? error.message : String(error);
                console.error(`Route failed to load: ${detail}`);
                void reloadOrSayFailed(error);
            });
            return {
                rerender: () => {
                    if (mounted !== null) {
                        mounted.rerender();
                        return;
                    }
                    loading?.nameTab(params);
                    if (saysFailed) {
                        render(failed(), host);
                    } else {
                        loading?.draw(host, params, url);
                    }
                },
                unmount: () => {
                    disposed = true;
                    stopWatching?.();
                    mounted?.unmount();
                },
                get update() {
                    return mounted?.update;
                },
            };
        },
        pattern,
    };
}

/** A route's parameters as the path carries them percent-encoded, decoded; null for one that does not decode. */
function decodeParams(groups: Record<string, string> | undefined): Record<string, string> | null {
    try {
        return Object.fromEntries(
            Object.entries(groups ?? {}).map(([name, value]) => [name, decodeURIComponent(value)]),
        );
    } catch (error: unknown) {
        if (error instanceof URIError) {
            return null;
        }
        throw error;
    }
}

/** The first route matching `path`, with its decoded parameters; none when no route matches or they do not decode. */
function matchRoute(
    routes: readonly Route[],
    path: string,
): { params: Record<string, string>; route: Route } | undefined {
    for (const route of routes) {
        const match = path.match(route.pattern);
        if (match) {
            const params = decodeParams(match.groups);
            return params === null ? undefined : { params, route };
        }
    }
    return undefined;
}

function isRegisteredUrl(routes: readonly Route[], url: URL): boolean {
    return url.origin === window.location.origin && matchRoute(routes, url.pathname) !== undefined;
}

function moveInPlace(target: URL, replace: boolean): void {
    if (replace || target.href === window.location.href) {
        history.replaceState(null, "", target.href);
    } else {
        history.pushState(null, "", target.href);
    }
    window.scrollTo(0, 0);
}

/**
 * Mount the route matching the location into `host`, unmounting the previous one first, and again on every
 * history navigation; a path no route matches goes to `onUnmatched`. A view that takes updates gets a new address of
 * its own route and parameters through `update` instead.
 */
export function startRouter(
    host: HTMLElement,
    routes: readonly Route[],
    onUnmatched: () => void,
    claimPop?: () => boolean,
): Router {
    let mounted: MountedView | null = null;
    let mountedRoute: Route | null = null;
    let mountedParams = "";

    function resolve(): void {
        const matched = matchRoute(routes, window.location.pathname);
        const url = new URL(window.location.href);
        const params = JSON.stringify(matched?.params);
        if (matched?.route === mountedRoute && params === mountedParams && mounted?.update) {
            mounted.update(url);
            return;
        }
        mounted?.unmount();
        mounted = null;
        mountedRoute = null;
        if (!matched) {
            onUnmatched();
            return;
        }
        mounted = asMountedView(matched.route.mount(host, matched.params, url));
        mountedRoute = matched.route;
        mountedParams = params;
    }

    function navigate(url: string, options: NavigateOptions = {}): void {
        const target = new URL(url, window.location.href);
        if (!isRegisteredUrl(routes, target)) {
            if (options.replace) {
                window.location.replace(target.href);
            } else {
                window.location.assign(target.href);
            }
            return;
        }
        moveInPlace(target, options.replace ?? false);
        resolve();
    }

    window.addEventListener("popstate", () => {
        if (!claimPop?.()) {
            resolve();
        }
    });
    resolve();
    return {
        leavingGivesUpSeat: () => mounted?.leavingGivesUpSeat?.() ?? false,
        navigate,
        rerender: () => mounted?.rerender(),
    };
}

function isPlainLeftClick(event: MouseEvent): boolean {
    const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
    return !event.defaultPrevented && event.button === 0 && !modified;
}

function clickedLink(event: MouseEvent): HTMLAnchorElement | null {
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    return link instanceof HTMLAnchorElement ? link : null;
}

function opensInPlace(link: HTMLAnchorElement): boolean {
    const fragmentOnly = link.getAttribute("href")?.startsWith("#") ?? false;
    const target = link.target.toLowerCase();
    const inSameWindow = target === "" || target === "_self";
    return inSameWindow && !link.hasAttribute("download") && !fragmentOnly;
}

export function linkClickedInPlace(event: MouseEvent): HTMLAnchorElement | null {
    const link = isPlainLeftClick(event) ? clickedLink(event) : null;
    return link !== null && opensInPlace(link) ? link : null;
}

function interceptedUrl(event: MouseEvent, routes: readonly Route[]): URL | null {
    const link = linkClickedInPlace(event);
    if (link === null) {
        return null;
    }
    const url = new URL(link.href);
    return isRegisteredUrl(routes, url) ? url : null;
}

export function interceptLinks(
    router: Router,
    routes: readonly Route[],
    root: Document | Element = document,
): void {
    root.addEventListener("click", (event) => {
        if (!(event instanceof MouseEvent)) {
            return;
        }
        const url = interceptedUrl(event, routes);
        if (url === null) {
            return;
        }
        event.preventDefault();
        router.navigate(url.href);
    });
}
