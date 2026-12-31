import { linkClickedInPlace } from "@ronin/shared/router";

import { fetchPageHtml } from "@/api";
import { storeCsrfToken } from "@/app/page-meta";
import { watchSlowAnswer } from "@/connection-notice";

const NOTICE_SELECTOR = "[data-browser-notice]";
const CSRF_TOKEN_SELECTOR = 'meta[name="csrf-token"]';
const TAB_LINK_SELECTOR = "[data-manual-tabs] a";

interface ServerPage {
    readonly content: readonly Node[];
    readonly title: string;
}

interface PendingPage {
    readonly stopWatching: () => void;
}

interface PageStore {
    readonly add: (path: string, page: ServerPage) => void;
    readonly find: (path: string) => ServerPage | null;
    readonly load: (path: string) => Promise<ServerPage | null>;
}

interface PageOpener {
    readonly add: (path: string, page: ServerPage) => void;
    readonly dropPending: () => void;
    readonly find: (path: string) => ServerPage | null;
    readonly forgetAll: () => void;
    readonly loadAhead: (path: string) => void;
    readonly open: (
        path: string,
        showPage: (page: ServerPage) => void,
        openAsDocument: () => void,
    ) => void;
}

function readServerPage(page: Document, main: Element): ServerPage {
    const content = [...main.childNodes].filter(
        (node) => !(node instanceof Element && node.matches(NOTICE_SELECTOR)),
    );
    return { content, title: page.title };
}

function adoptCsrfToken(page: Document): void {
    const csrfToken = page.querySelector<HTMLMetaElement>(CSRF_TOKEN_SELECTOR)?.content;
    if (csrfToken) {
        storeCsrfToken(csrfToken);
    }
}

async function fetchServerPage(path: string): Promise<ServerPage | null> {
    const text = await fetchPageHtml(path);
    if (text === null) {
        return null;
    }
    const page = new DOMParser().parseFromString(text, "text/html");
    const main = page.querySelector("main");
    if (main === null) {
        console.error(`${path} answered no main content`);
        return null;
    }
    adoptCsrfToken(page);
    return readServerPage(page, main);
}

function createPageStore(): PageStore {
    const loaded = new Map<string, ServerPage>();
    const loading = new Map<string, Promise<ServerPage | null>>();

    async function loadOnce(path: string): Promise<ServerPage | null> {
        const page = await fetchServerPage(path);
        loading.delete(path);
        if (page !== null) {
            loaded.set(path, page);
        }
        return page;
    }

    return {
        add: (path, page) => {
            loaded.set(path, page);
        },
        find: (path) => loaded.get(path) ?? null,
        load: (path) => {
            const request = loading.get(path) ?? loadOnce(path);
            loading.set(path, request);
            return request;
        },
    };
}

/** Opens one page at a time: a page asked for later, or `dropPending`, takes the place of one still loading. */
function createPageOpener(): PageOpener {
    let store = createPageStore();
    let pending: PendingPage | null = null;

    function dropPending(): void {
        pending?.stopWatching();
        pending = null;
    }

    async function showOnceLoaded(
        path: string,
        showPage: (page: ServerPage) => void,
        openAsDocument: () => void,
    ): Promise<void> {
        dropPending();
        const request = { stopWatching: watchSlowAnswer() };
        pending = request;
        const page = await store.load(path);
        if (pending !== request) {
            return;
        }
        dropPending();
        if (page === null) {
            openAsDocument();
        } else {
            showPage(page);
        }
    }

    function open(
        path: string,
        showPage: (page: ServerPage) => void,
        openAsDocument: () => void,
    ): void {
        const page = store.find(path);
        if (page === null) {
            void showOnceLoaded(path, showPage, openAsDocument);
            return;
        }
        dropPending();
        showPage(page);
    }

    return {
        add: (path, page) => store.add(path, page),
        dropPending,
        find: (path) => store.find(path),
        forgetAll: () => {
            store = createPageStore();
        },
        loadAhead: (path) => {
            void store.load(path);
        },
        open,
    };
}

function revealCurrentTab(main: HTMLElement): void {
    const strip = main.querySelector("[data-manual-tabs]");
    const current = strip?.querySelector('[aria-current="page"]');
    if (!strip || !current) {
        return;
    }
    const pastEnd = current.getBoundingClientRect().right - strip.getBoundingClientRect().right;
    strip.scrollLeft += Math.max(0, pastEnd);
}

function scrollToStart(hash: string): void {
    const section = hash === "" ? null : document.getElementById(hash.slice(1));
    if (section === null) {
        window.scrollTo(0, 0);
    } else {
        section.scrollIntoView();
    }
}

/**
 * Keep a page the server renders in place: its tabs, where it has them, and a language switch, which the returned
 * function answers, replace the content alone, so the header never leaves the screen. A tab that cannot be loaded opens
 * as a document instead.
 */
export function startServerPages(main: HTMLElement, onTabShown: () => void): () => void {
    const tabPaths: ReadonlySet<string> = new Set(
        [...main.querySelectorAll<HTMLAnchorElement>(TAB_LINK_SELECTOR)].map(
            (link) => link.pathname,
        ),
    );
    let shownPath = window.location.pathname;
    let shownPage = readServerPage(document, main);
    const pages = createPageOpener();
    pages.add(shownPath, shownPage);

    function show(path: string, page: ServerPage): void {
        const notice = main.querySelector(NOTICE_SELECTOR);
        main.replaceChildren(...(notice ? [notice] : []), ...page.content);
        revealCurrentTab(main);
        document.title = page.title;
        shownPath = path;
        shownPage = page;
    }

    function showTab(path: string, page: ServerPage): void {
        show(path, page);
        main.focus({ preventScroll: true });
        onTabShown();
    }

    function loadOtherTabs(): void {
        for (const path of tabPaths) {
            if (path !== shownPath) {
                pages.loadAhead(path);
            }
        }
    }

    function openTab(target: URL): void {
        pages.open(
            target.pathname,
            (page) => {
                if (target.href === window.location.href) {
                    history.replaceState(null, "", target.href);
                } else {
                    history.pushState(null, "", target.href);
                }
                showTab(target.pathname, page);
                scrollToStart(target.hash);
            },
            () => window.location.assign(target.href),
        );
    }

    function openClickedTab(event: MouseEvent): void {
        const link = linkClickedInPlace(event);
        if (link === null) {
            return;
        }
        if (link.origin !== window.location.origin || !tabPaths.has(link.pathname)) {
            pages.dropPending();
            return;
        }
        event.preventDefault();
        openTab(new URL(link.href));
    }

    function renewShownPage(): void {
        const path = shownPath;
        pages.open(
            path,
            (page) => show(path, page),
            () => {},
        );
    }

    function showAddress(): void {
        const path = window.location.pathname;
        if (path !== shownPath) {
            pages.open(
                path,
                (page) => showTab(path, page),
                () => window.location.reload(),
            );
        } else if (pages.find(path) === shownPage) {
            pages.dropPending();
        } else {
            renewShownPage();
        }
    }

    function reloadInNewLanguage(): void {
        pages.forgetAll();
        showAddress();
        loadOtherTabs();
    }

    document.addEventListener("click", openClickedTab);
    window.addEventListener("popstate", showAddress);
    window.addEventListener("beforeunload", pages.dropPending);
    revealCurrentTab(main);
    loadOtherTabs();
    return reloadInNewLanguage;
}
