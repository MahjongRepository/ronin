import { supportsBoardCss } from "@ronin/shared/browser-support";
import { LANGUAGE_NAMES, LOCALES, type Locale } from "@ronin/shared/locale";
import { switchLocale } from "@ronin/shared/locale-switch";
import { linkClickedInPlace } from "@ronin/shared/router";
import { clearAllGameSessions } from "@ronin/shared/session-storage";
import { type TemplateResult, html, nothing, render } from "lit-html";

import { type PageMeta, readCsrfToken } from "@/app/page-meta";
import { type Session, type SessionUser } from "@/app/session";
import { pageLocale, t } from "@/i18n";

export interface ChromeMounts {
    readonly content: HTMLElement;
    readonly footer: HTMLElement;
    readonly nav: HTMLElement;
    readonly notice: HTMLElement | null;
}

export interface Chrome {
    readonly render: () => void;
    readonly showSession: (session: Session) => void;
    readonly switchLanguage: (locale: Locale) => void;
}

export interface ChromeCallbacks {
    readonly onLanguageSwitched: () => void;
    readonly openSettings?: () => void;
}

const HAND_ANALYSIS_PATH = "/play/analysis";
const TOURNAMENTS_PATH = "/tournaments";
const SETTINGS_PATH = "/settings";
const STATS_PATH = "/stats";

function withoutTrailingSlash(path: string): string {
    return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

function currentPage(path: string, href: string): "page" | typeof nothing {
    return withoutTrailingSlash(path) === href ? "page" : nothing;
}

function currentSection(path: string, href: string): "page" | "true" | typeof nothing {
    const current = withoutTrailingSlash(path);
    if (current === href) {
        return "page";
    }
    return current.startsWith(`${href}/`) ? "true" : nothing;
}

function isSameAccount(shown: Session | undefined, loaded: Session): boolean {
    if (shown === undefined) {
        return false;
    }
    if (shown.user === null || loaded.user === null) {
        return shown.user === loaded.user;
    }
    return (
        shown.user.username === loaded.user.username && shown.user.isGuest === loaded.user.isGuest
    );
}

function nextQuery(url: URL): string {
    const next = url.searchParams.get("next");
    return next ? `?${new URLSearchParams({ next }).toString()}` : "";
}

function userLinks(path: string): TemplateResult {
    return html`<li class="lobby-nav-folding">
            <a href=${STATS_PATH} class="lobby-nav-link" aria-current=${currentSection(path, STATS_PATH)}
                >${t("nav.stats")}</a
            >
        </li>
        <li>
            <a href="/games" class="lobby-nav-link" aria-current=${currentPage(path, "/games")}
                >${t("nav.games")}</a
            >
        </li>
        <li class="lobby-nav-folding">
            <a
                href=${TOURNAMENTS_PATH}
                class="lobby-nav-link"
                aria-current=${currentSection(path, TOURNAMENTS_PATH)}
                >${t("nav.tournaments")}</a
            >
        </li>`;
}

function foldedPanelItems(path: string): TemplateResult {
    return html`<div class="lobby-account-folded">
        <a href=${STATS_PATH} class="lobby-menu-item" aria-current=${currentSection(path, STATS_PATH)}
            ><span>${t("nav.stats")}</span></a
        >
        <a
            href=${TOURNAMENTS_PATH}
            class="lobby-menu-item"
            aria-current=${currentSection(path, TOURNAMENTS_PATH)}
            ><span>${t("nav.tournaments")}</span></a
        >
        <a href=${HAND_ANALYSIS_PATH} class="lobby-menu-item"><span>${t("nav.hand_analysis")}</span></a>
        <hr class="lobby-menu-divider" />
    </div>`;
}

function prepareLogout(event: SubmitEvent): void {
    clearAllGameSessions();
    const form = event.currentTarget;
    const input = form instanceof HTMLFormElement ? form.elements.namedItem("csrf_token") : null;
    if (input instanceof HTMLInputElement) {
        input.value = readCsrfToken();
    }
}

function cogIcon(): TemplateResult {
    return html`<svg class="lobby-settings-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle
            cx="12"
            cy="12"
            r="8.5"
            fill="none"
            stroke="currentColor"
            stroke-width="3.5"
            stroke-dasharray="3.338 3.338"
        />
        <circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="2.5" />
    </svg>`;
}

function personIcon(): TemplateResult {
    return html`<svg
        class="lobby-account-icon"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <circle cx="8" cy="5.5" r="2.75" />
        <path d="M2.75 14c0-2.9 2.35-4.75 5.25-4.75s5.25 1.85 5.25 4.75" />
    </svg>`;
}

function chevronIcon(): TemplateResult {
    return html`<svg
        class="lobby-menu-chevron"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <path d="M4 6l4 4 4-4" />
    </svg>`;
}

function wrenchIcon(): TemplateResult {
    return html`<svg
        class="lobby-tools-icon"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <path
            d="M10.75 2.25a3 3 0 0 0-3 3.9l-5 5a1.4 1.4 0 0 0 2 2l5-5a3 3 0 0 0 3.9-3.9l-1.9 1.9-1.75-.25-.25-1.75z"
        />
    </svg>`;
}

function santaHat(): TemplateResult {
    return html`<svg class="lobby-santa-hat" viewBox="0 0 40 34" aria-hidden="true">
        <path class="lobby-santa-hat-cap" d="M4 25C5 14 12 5 22 4c7-1 13 4 14 11l-5 8Z" />
        <path class="lobby-santa-hat-fold" d="M24 5c6 0 11 4 12 10l-5 8c0-7-2-13-7-18Z" />
        <path class="lobby-santa-hat-fur" d="M3 24q14-4 28-2 3 1 2 5-1 3-4 3-12-2-24 2-4 0-4-4 0-3 2-4Z" />
        <circle class="lobby-santa-hat-fur" cx="35.5" cy="16" r="4.5" />
    </svg>`;
}

function logoutIcon(): TemplateResult {
    return html`<svg
        class="lobby-menu-item-icon"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <path d="M6.5 2.5h-3.5v11h3.5" />
        <path d="M7 8h6.5M11 5.5l2.5 2.5-2.5 2.5" />
    </svg>`;
}

interface Menu {
    readonly open: boolean;
    readonly close: () => void;
    readonly closeAndFocusToggle: () => void;
    readonly toggle: () => void;
}

interface AccountMenu extends Menu {
    readonly chooseSettings: ((event: MouseEvent) => void) | typeof nothing;
}

interface Menus {
    readonly account: AccountMenu;
    readonly tools: Menu;
}

type MenuName = keyof Menus;

const MENU_PARTS: Readonly<Record<MenuName, { readonly root: string; readonly toggle: string }>> = {
    account: { root: ".lobby-account-menu", toggle: ".lobby-account-toggle" },
    tools: { root: ".lobby-tools-menu", toggle: ".lobby-tools-toggle" },
};

export function toggleOfMenuHolding(link: Element): HTMLElement | null {
    for (const { root, toggle } of Object.values(MENU_PARTS)) {
        const menu = link.closest(root);
        if (menu !== null) {
            return menu.querySelector<HTMLElement>(toggle);
        }
    }
    return null;
}

const ACCOUNT_PANEL_ID = "lobby-account-panel";
const TOOLS_PANEL_ID = "lobby-tools-panel";

function closeOnEscape(menu: Menu): (event: KeyboardEvent) => void {
    return (event) => {
        if (event.key !== "Escape" || !menu.open) {
            return;
        }
        event.preventDefault();
        menu.closeAndFocusToggle();
    };
}

function closeOnFocusLeaving(menu: Menu): (event: FocusEvent) => void {
    return ({ currentTarget, relatedTarget }) => {
        if (
            menu.open &&
            currentTarget instanceof Element &&
            relatedTarget instanceof Node &&
            !currentTarget.contains(relatedTarget)
        ) {
            menu.close();
        }
    };
}

function closeOnItemChoice(menu: Menu): (event: MouseEvent) => void {
    return (event) => {
        if (event.target instanceof Element && event.target.closest("a, button")) {
            menu.close();
        }
    };
}

function toolsItems(menu: Menu, folding: boolean): TemplateResult {
    return html`<li
        class=${folding ? "lobby-nav-folding lobby-tools-menu" : "lobby-tools-menu"}
        @keydown=${closeOnEscape(menu)}
        @focusout=${closeOnFocusLeaving(menu)}
    >
        <button
            type="button"
            class="lobby-nav-link lobby-tools-toggle"
            aria-expanded=${menu.open ? "true" : "false"}
            aria-controls=${TOOLS_PANEL_ID}
            aria-label=${t("nav.tools")}
            @click=${menu.toggle}
        >
            ${wrenchIcon()}<span class="lobby-tools-label">${t("nav.tools")}</span>${chevronIcon()}
        </button>
        <div
            id=${TOOLS_PANEL_ID}
            class="lobby-menu-panel lobby-tools-panel"
            ?hidden=${!menu.open}
            @click=${closeOnItemChoice(menu)}
        >
            <a href=${HAND_ANALYSIS_PATH} class="lobby-menu-item"
                ><span>${t("nav.hand_analysis")}</span></a
            >
        </div>
    </li>`;
}

function accountPanel(user: SessionUser, path: string, menu: AccountMenu): TemplateResult {
    return html`<div
        id=${ACCOUNT_PANEL_ID}
        class="lobby-menu-panel lobby-account-panel"
        ?hidden=${!menu.open}
        @click=${closeOnItemChoice(menu)}
    >
        <p class="lobby-account-name">${user.username}</p>
        ${foldedPanelItems(path)}
        <a
            href=${SETTINGS_PATH}
            class="lobby-menu-item"
            aria-current=${currentPage(path, SETTINGS_PATH)}
            @click=${menu.chooseSettings}
            >${cogIcon()}<span>${t("nav.settings")}</span></a
        >
        <hr class="lobby-menu-divider" />
        <form method="POST" action="/logout" @submit=${prepareLogout}>
            <input type="hidden" name="csrf_token" value=${readCsrfToken()} />
            <button type="submit" class="lobby-menu-item">
                ${logoutIcon()}<span>${t("nav.log_out")}</span>
            </button>
        </form>
    </div>`;
}

function accountItems(user: SessionUser, path: string, menu: AccountMenu): TemplateResult {
    return html`<li
        class="lobby-account-menu"
        @keydown=${closeOnEscape(menu)}
        @focusout=${closeOnFocusLeaving(menu)}
    >
        <button
            type="button"
            class="lobby-account-toggle"
            aria-expanded=${menu.open ? "true" : "false"}
            aria-controls=${ACCOUNT_PANEL_ID}
            aria-label=${t("nav.account_menu", { username: user.username })}
            @click=${menu.toggle}
        >
            ${personIcon()}<span class="lobby-username" title=${user.username}>${user.username}</span
            >${chevronIcon()}
        </button>
        ${accountPanel(user, path, menu)}
    </li>`;
}

const SIGN_IN_PATHS: ReadonlySet<string> = new Set(["/login", "/register"]);

function signInItems(url: URL): TemplateResult | typeof nothing {
    if (SIGN_IN_PATHS.has(withoutTrailingSlash(url.pathname))) {
        return nothing;
    }
    const query = nextQuery(url);
    return html`<li>
            <a href="/login${query}" class="lobby-nav-link">${t("nav.log_in")}</a>
        </li>
        <li class="lobby-nav-register">
            <a href="/register${query}" class="lobby-link-btn outline lobby-small-btn"
                >${t("nav.register")}</a
            >
        </li>`;
}

function rightItems(
    session: Session | undefined,
    url: URL,
    menu: AccountMenu,
): TemplateResult | typeof nothing {
    if (session === undefined) {
        return nothing;
    }
    return session.user ? accountItems(session.user, url.pathname, menu) : signInItems(url);
}

function skipLink(content: HTMLElement): TemplateResult {
    function focusContent(event: MouseEvent): void {
        event.preventDefault();
        content.focus();
    }
    return html`<a href="#lobby-spa" class="lobby-skip-link" @click=${focusContent}
        >${t("nav.skip_to_content")}</a
    >`;
}

function navTemplate(
    content: HTMLElement,
    session: Session | undefined,
    url: URL,
    menus: Menus,
): TemplateResult {
    const user = session?.user ?? null;
    return html`${skipLink(content)}
        <ul class=${session?.user === null ? "lobby-nav-visitor" : nothing}>
            <li>
                <a href="/" class="lobby-brand" aria-label="Ronin"
                    ><span class="lobby-logo" aria-hidden="true"
                        ><svg viewBox="0 0 1024 1024"><use href="#ronin-logo"></use></svg></span
                    ><span class="lobby-wordmark"><span class="lobby-wordmark-name">${santaHat()}Ronin</span> <span class="lobby-beta">${t("nav.beta")}</span></span></a
                >
            </li>
            ${user ? userLinks(url.pathname) : nothing}
            ${session === undefined ? nothing : toolsItems(menus.tools, user !== null)}
        </ul>
        <ul class=${user ? "lobby-account" : nothing}>
            ${rightItems(session, url, menus.account)}
        </ul>`;
}

function versionTemplate(meta: PageMeta): TemplateResult | string {
    if (!meta.releaseUrl) {
        return `v${meta.appVersion}`;
    }
    return html`<a href=${meta.releaseUrl} target="_blank" rel="noopener">v${meta.appVersion}</a>`;
}

function devLinksTemplate(meta: PageMeta): TemplateResult | typeof nothing {
    if (!meta.devMode) {
        return nothing;
    }
    return html`<nav class="footer-dev-links" aria-label=${t("footer.dev_links_label")}>
        <a href="/storybook">${t("footer.lobby_storybook")}</a>
        <a href="/play/storybook">${t("footer.game_storybook")}</a>
    </nav>`;
}

function languageButtons(onLanguage: (locale: Locale) => void): TemplateResult[] {
    const current = pageLocale();
    return LOCALES.map(
        (locale) =>
            html`<button
                type="button"
                lang=${locale}
                aria-current=${locale === current ? "true" : nothing}
                @click=${() => onLanguage(locale)}
            >${LANGUAGE_NAMES[locale]}</button>`,
    );
}

function footerTemplate(
    meta: PageMeta,
    path: string,
    onLanguage: (locale: Locale) => void,
): TemplateResult {
    return html`<div class="footer-content">
        <small class="footer-meta">
            <span>&copy; ${meta.currentYear} Ronin</span>
            <span>${versionTemplate(meta)}</span>
            <a href="/terms" aria-current=${currentPage(path, "/terms")}>${t("footer.terms")}</a>
            <a href="/privacy" aria-current=${currentPage(path, "/privacy")}>${t("footer.privacy")}</a>
        </small>
        <form class="footer-lang" aria-label=${t("footer.language_label")}>${languageButtons(onLanguage)}</form>
        ${devLinksTemplate(meta)}
    </div>`;
}

function renderNotice(notice: HTMLElement): void {
    notice.hidden = supportsBoardCss();
    render(html`<p>${t("common.unsupported_browser")}</p>`, notice);
}

export function startChrome(
    mounts: ChromeMounts,
    meta: PageMeta,
    { onLanguageSwitched, openSettings }: ChromeCallbacks,
    seededSession: Session | null,
): Chrome {
    let session: Session | undefined = seededSession ?? undefined;
    let openMenu: MenuName | null = null;
    mounts.content.tabIndex = -1;

    function setOpenMenu(name: MenuName | null): void {
        openMenu = name;
        drawChrome();
    }

    function menuOf(name: MenuName): Menu {
        return {
            close: () => setOpenMenu(null),
            closeAndFocusToggle: () => {
                setOpenMenu(null);
                mounts.nav.querySelector<HTMLButtonElement>(MENU_PARTS[name].toggle)?.focus();
            },
            open: openMenu === name,
            toggle: () => setOpenMenu(openMenu === name ? null : name),
        };
    }

    function accountMenu(): AccountMenu {
        const menu = menuOf("account");
        if (openSettings === undefined) {
            return { ...menu, chooseSettings: nothing };
        }
        return {
            ...menu,
            chooseSettings: (event) => {
                if (linkClickedInPlace(event) === null) {
                    return;
                }
                event.preventDefault();
                menu.closeAndFocusToggle();
                if (withoutTrailingSlash(window.location.pathname) !== SETTINGS_PATH) {
                    openSettings();
                }
            },
        };
    }

    function closeOnOutsideClick(event: MouseEvent): void {
        if (openMenu === null) {
            return;
        }
        const menu = mounts.nav.querySelector(MENU_PARTS[openMenu].root);
        if (!(event.target instanceof Node && menu?.contains(event.target))) {
            setOpenMenu(null);
        }
    }

    function renderChrome(): void {
        openMenu = null;
        drawChrome();
    }

    function drawChrome(): void {
        const url = new URL(window.location.href);
        mounts.nav.setAttribute("aria-label", t("nav.aria_label"));
        render(
            navTemplate(mounts.content, session, url, {
                account: accountMenu(),
                tools: menuOf("tools"),
            }),
            mounts.nav,
        );
        render(footerTemplate(meta, url.pathname, switchLanguage), mounts.footer);
        if (mounts.notice) {
            renderNotice(mounts.notice);
        }
    }

    function switchLanguage(locale: Locale): void {
        if (locale === pageLocale()) {
            return;
        }
        switchLocale(locale);
        renderChrome();
        onLanguageSwitched();
    }

    document.addEventListener("click", closeOnOutsideClick);
    return {
        render: renderChrome,
        showSession(loaded) {
            const unchanged = isSameAccount(session, loaded);
            session = loaded;
            if (!unchanged) {
                renderChrome();
            }
        },
        switchLanguage,
    };
}
