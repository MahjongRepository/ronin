import {
    type MountedView,
    type Route,
    type Unmount,
    interceptLinks,
    startRouter,
} from "@ronin/shared/router";
import { render } from "lit-html";

import { type Chrome, type ChromeMounts, startChrome } from "@/app/chrome";
import { askBeforeGivingUpSeat } from "@/app/leave-question";
import { pageFailedView } from "@/app/page-failed";
import { type PageMeta, readPageMeta } from "@/app/page-meta";
import { lobbyRoutes } from "@/app/routes";
import {
    fetchSession,
    parseSession,
    readSessionSeed,
    rememberSession,
    watchLoadedSessions,
} from "@/app/session";
import { redrawConnectionNotice } from "@/connection-notice";
import { dismissLobbyDialogs } from "@/lobby-dialog";
import { startLobbySounds } from "@/lobby-sounds";
import { readErrorPage, renderErrorView } from "@/retained/error-view";
import { startServerPages } from "@/retained/server-pages";
import { createSettingsDialog } from "@/settings/dialog";

function findChromeMounts(host: HTMLElement): ChromeMounts | null {
    const nav = document.querySelector<HTMLElement>("[data-lobby-nav]");
    const footer = document.querySelector<HTMLElement>("[data-lobby-footer]");
    if (nav === null || footer === null) {
        return null;
    }
    return {
        content: host,
        footer,
        nav,
        notice: host.querySelector<HTMLElement>("[data-browser-notice]"),
    };
}

function withDismissalOnUpdate(mounted: Unmount | MountedView): Unmount | MountedView {
    if (typeof mounted === "function") {
        return mounted;
    }
    return {
        leavingGivesUpSeat: mounted.leavingGivesUpSeat,
        rerender: mounted.rerender,
        unmount: mounted.unmount,
        get update() {
            const { update } = mounted;
            if (update === undefined) {
                return undefined;
            }
            return (url: URL) => {
                dismissLobbyDialogs();
                update(url);
            };
        },
    };
}

function withChromeRender(
    routes: readonly Route[],
    chrome: Chrome,
    afterMount: () => void,
): Route[] {
    let firstMount = true;
    return routes.map((route) => ({
        mount(host, params, url) {
            dismissLobbyDialogs();
            if (!firstMount) {
                host.focus({ preventScroll: true });
            }
            firstMount = false;
            const mounted = route.mount(host, params, url);
            afterMount();
            chrome.render();
            return withDismissalOnUpdate(mounted);
        },
        pattern: route.pattern,
    }));
}

async function showSession(chrome: Chrome): Promise<void> {
    const session = await fetchSession();
    if (session !== null) {
        chrome.showSession(session);
    }
}

function startShell(host: HTMLElement, mounts: ChromeMounts, meta: PageMeta): void {
    let firstViewSeed = readSessionSeed();
    const seededSession = parseSession(firstViewSeed);
    rememberSession(seededSession);
    const chrome = startChrome(
        mounts,
        meta,
        {
            onLanguageSwitched: () => {
                router.rerender();
                settingsDialog.rerender();
                redrawConnectionNotice();
            },
            openSettings: () => settingsDialog.open(),
        },
        seededSession,
    );
    function redrawAchievements(): void {
        chrome.render();
        router.rerender();
    }
    const settingsDialog = createSettingsDialog({
        onAchievementsChanged: redrawAchievements,
        setLanguage: chrome.switchLanguage,
    });
    watchLoadedSessions(chrome.showSession);
    const routes = withChromeRender(
        lobbyRoutes({
            navigate: (url, options) => router.navigate(url, options),
            onAchievementsChanged: redrawAchievements,
            sessionSeed: () => firstViewSeed,
            setLanguage: chrome.switchLanguage,
        }),
        chrome,
        () => {
            firstViewSeed = null;
        },
    );
    let started = false;
    function showUnmatched(): void {
        if (started) {
            window.location.reload();
            return;
        }
        render(pageFailedView(), host);
        chrome.render();
    }
    const router = startRouter(host, routes, showUnmatched, settingsDialog.claimPop);
    started = true;
    askBeforeGivingUpSeat(mounts.nav, router);
    askBeforeGivingUpSeat(mounts.footer, router);
    interceptLinks(router, routes);
    if (seededSession === null) {
        void fetchSession();
    }
}

export function startLobbyApp(host: HTMLElement): void {
    const meta = readPageMeta();
    const mounts = findChromeMounts(host);
    if (meta === null || mounts === null) {
        console.error("lobby shell is missing its page meta or chrome mounts");
        render(pageFailedView(), host);
        return;
    }
    startLobbySounds();
    startShell(host, mounts, meta);
}

function startErrorView(host: HTMLElement): () => void {
    const page = readErrorPage();
    function draw(): void {
        renderErrorView(host, page);
    }
    draw();
    return draw;
}

function startRetainedContent(main: HTMLElement, onTabShown: () => void): () => void {
    const errorHost = main.querySelector<HTMLElement>("[data-error-view]");
    return errorHost === null ? startServerPages(main, onTabShown) : startErrorView(errorHost);
}

export function startRetainedPage(): void {
    const meta = readPageMeta();
    const main = document.querySelector<HTMLElement>("main");
    const mounts = main === null ? null : findChromeMounts(main);
    if (meta === null || main === null || mounts === null) {
        console.error("lobby page is missing its page meta or chrome mounts");
        return;
    }
    const chrome = startChrome(
        mounts,
        meta,
        { onLanguageSwitched: startRetainedContent(main, () => chrome.render()) },
        null,
    );
    chrome.render();
    void showSession(chrome);
}
