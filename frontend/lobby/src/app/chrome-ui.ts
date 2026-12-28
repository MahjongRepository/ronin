import { LANGUAGE_NAMES, LOCALES, type Locale } from "@ronin/shared/locale";
import { type TemplateResult, html, nothing } from "lit-html";

import { LEARN_SHOWN } from "@/app/learn-shown";
import { logoIcon } from "@/app/logo-ui";
import { type PageMeta, readCsrfToken } from "@/app/page-meta";
import { type Session, type SessionUser } from "@/app/session";
import { chevronIcon } from "@/chevron";
import { HAND_ANALYSIS_PATH } from "@/hand-analysis/state";
import { pageLocale, t } from "@/i18n";
import { playerAchievementsPath } from "@/stats/state";

export interface Menu {
    readonly open: boolean;
    readonly close: () => void;
    readonly closeAndFocusToggle: () => void;
    readonly toggle: () => void;
}

export interface AccountMenu extends Menu {
    readonly marksNewAchievements: boolean;
    readonly showsAchievements: boolean;
    readonly chooseSettings: ((event: MouseEvent) => void) | typeof nothing;
    readonly prepareLogout: (event: SubmitEvent) => void;
}

export interface LanguageMenu extends Menu {
    readonly choose: (locale: Locale) => void;
}

export interface Menus {
    readonly account: AccountMenu;
    readonly language: LanguageMenu;
    readonly tools: Menu;
}

const TOURNAMENTS_PATH = "/tournaments";
export const SETTINGS_PATH = "/settings";
const STATS_PATH = "/stats";
const LEARN_PATH = "/learn";
const ACHIEVEMENTS_PATH = "/achievements";

const DISCORD_URL = "https://discord.gg/8daz26RxzW";
const TELEGRAM_URL = "https://t.me/ronin_mahjong";
const FEEDBACK_URLS: Readonly<Record<Locale, string>> = {
    en: DISCORD_URL,
    ja: DISCORD_URL,
    ru: TELEGRAM_URL,
};

export function withoutTrailingSlash(path: string): string {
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

function currentStats(path: string): "page" | "true" | typeof nothing {
    return withoutTrailingSlash(path) === ACHIEVEMENTS_PATH
        ? "true"
        : currentSection(path, STATS_PATH);
}

function nextQuery(url: URL): string {
    const next = url.searchParams.get("next");
    return next ? `?${new URLSearchParams({ next }).toString()}` : "";
}

function learnNavItem(path: string): TemplateResult | typeof nothing {
    if (!LEARN_SHOWN) {
        return nothing;
    }
    return html`<li class="lobby-learn-folding">
        <a href=${LEARN_PATH} class="lobby-nav-link" aria-current=${currentSection(path, LEARN_PATH)}
            >${t("nav.learn")}</a
        >
    </li>`;
}

function userLinks(path: string): TemplateResult {
    return html`<li class="lobby-nav-folding">
            <a href=${STATS_PATH} class="lobby-nav-link" aria-current=${currentStats(path)}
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
        </li>
        ${learnNavItem(path)}`;
}

function foldedToolsItem(path: string): TemplateResult {
    return html`<a
        href=${HAND_ANALYSIS_PATH}
        class="lobby-menu-item"
        aria-current=${currentPage(path, HAND_ANALYSIS_PATH)}
        ><span>${t("nav.hand_analysis")}</span></a
    >`;
}

function foldedLearnAndTools(path: string): TemplateResult {
    if (!LEARN_SHOWN) {
        return html`<div class="lobby-account-folded-tools">
            ${foldedToolsItem(path)}
            <hr class="lobby-menu-divider" />
        </div>`;
    }
    return html`<div class="lobby-account-folded-learn">
        <a href=${LEARN_PATH} class="lobby-menu-item" aria-current=${currentSection(path, LEARN_PATH)}
            ><span>${t("nav.learn")}</span></a
        >
        <div class="lobby-account-folded-tools">${foldedToolsItem(path)}</div>
        <hr class="lobby-menu-divider" />
    </div>`;
}

function foldedPanelItems(path: string): TemplateResult {
    return html`<div class="lobby-account-folded">
        <a href=${STATS_PATH} class="lobby-menu-item" aria-current=${currentStats(path)}
            ><span>${t("nav.stats")}</span></a
        >
        <a
            href=${TOURNAMENTS_PATH}
            class="lobby-menu-item"
            aria-current=${currentSection(path, TOURNAMENTS_PATH)}
            ><span>${t("nav.tournaments")}</span></a
        >
    </div>
    ${foldedLearnAndTools(path)}`;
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

function globeIcon(): TemplateResult {
    return html`<svg
        class="lobby-language-icon"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <circle cx="8" cy="8" r="6" />
        <ellipse cx="8" cy="8" rx="2.6" ry="6" />
        <path d="M2.4 6h11.2M2.4 10h11.2" />
    </svg>`;
}

function checkIcon(): TemplateResult {
    return html`<svg
        class="lobby-menu-item-icon lobby-language-check"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
    >
        <path d="M3 8.5l3.25 3.25L13 5" />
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

function trophyIcon(): TemplateResult {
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
        <path d="M4.75 2.5h6.5v4a3.25 3.25 0 0 1-6.5 0z" />
        <path d="M4.75 3.75h-2.5c0 2.25 1 3.5 2.75 3.5M11.25 3.75h2.5c0 2.25-1 3.5-2.75 3.5" />
        <path d="M8 9.75v3.5M5.25 13.5h5.5" />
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

const ACCOUNT_PANEL_ID = "lobby-account-panel";
const LANGUAGE_PANEL_ID = "lobby-language-panel";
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

function toolsItems(path: string, menu: Menu, folding: boolean): TemplateResult {
    return html`<li
        class=${folding ? "lobby-tools-folding lobby-tools-menu" : "lobby-tools-menu"}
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
            <a
                href=${HAND_ANALYSIS_PATH}
                class="lobby-menu-item"
                aria-current=${currentPage(path, HAND_ANALYSIS_PATH)}
                ><span>${t("nav.hand_analysis")}</span></a
            >
        </div>
    </li>`;
}

function hasNewDot(user: SessionUser, menu: AccountMenu): boolean {
    return menu.marksNewAchievements && user.hasNewAchievements === true;
}

function achievementsLink(user: SessionUser, path: string, menu: AccountMenu): TemplateResult {
    const href = user.isGuest ? ACHIEVEMENTS_PATH : playerAchievementsPath(user.username);
    const newDot = hasNewDot(user, menu)
        ? html`<span class="lobby-new-dot"
              ><span class="lobby-visually-hidden">${t("nav.achievements_new")}</span></span
          >`
        : nothing;
    return html`<a
        href=${href}
        class="lobby-menu-item"
        aria-current=${currentPage(path, href)}
        >${trophyIcon()}<span>${t("nav.achievements")}${newDot}</span></a
    >`;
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
        ${menu.showsAchievements ? achievementsLink(user, path, menu) : nothing}
        <a
            href=${SETTINGS_PATH}
            class="lobby-menu-item"
            aria-current=${currentPage(path, SETTINGS_PATH)}
            @click=${menu.chooseSettings}
            >${cogIcon()}<span>${t("nav.settings")}</span></a
        >
        <hr class="lobby-menu-divider" />
        <form method="POST" action="/logout" @submit=${menu.prepareLogout}>
            <input type="hidden" name="csrf_token" value=${readCsrfToken()} />
            <button type="submit" class="lobby-menu-item">
                ${logoutIcon()}<span>${t("nav.log_out")}</span>
            </button>
        </form>
    </div>`;
}

function accountItems(user: SessionUser, path: string, menu: AccountMenu): TemplateResult {
    const { username } = user;
    const newDot = hasNewDot(user, menu);
    const label = newDot
        ? t("nav.account_menu_new_achievements", { username })
        : t("nav.account_menu", { username });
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
            aria-label=${label}
            @click=${menu.toggle}
        >
            <span class="lobby-account-avatar"
                >${personIcon()}${newDot ? html`<span class="lobby-new-dot"></span>` : nothing}</span
            ><span class="lobby-username" title=${username}>${username}</span>${chevronIcon()}
        </button>
        ${accountPanel(user, path, menu)}
    </li>`;
}

function languageChoice(locale: Locale, menu: LanguageMenu): TemplateResult {
    const current = locale === pageLocale();
    return html`<button
        type="button"
        class="lobby-menu-item"
        lang=${locale}
        aria-current=${current ? "true" : nothing}
        @click=${() => {
            menu.closeAndFocusToggle();
            menu.choose(locale);
        }}
    >
        <span>${LANGUAGE_NAMES[locale]}</span>${current ? checkIcon() : nothing}
    </button>`;
}

function languageItem(menu: LanguageMenu): TemplateResult {
    const language = LANGUAGE_NAMES[pageLocale()];
    return html`<li
        class="lobby-language-menu"
        @keydown=${closeOnEscape(menu)}
        @focusout=${closeOnFocusLeaving(menu)}
    >
        <button
            type="button"
            class="lobby-language-toggle"
            aria-expanded=${menu.open ? "true" : "false"}
            aria-controls=${LANGUAGE_PANEL_ID}
            aria-label=${t("nav.language_menu", { language })}
            @click=${menu.toggle}
        >
            ${globeIcon()}<span class="lobby-language-name">${language}</span>${chevronIcon()}
        </button>
        <div
            id=${LANGUAGE_PANEL_ID}
            class="lobby-menu-panel lobby-language-panel"
            ?hidden=${!menu.open}
        >
            ${LOCALES.map((locale) => languageChoice(locale, menu))}
        </div>
    </li>`;
}

const SIGN_IN_PATHS: ReadonlySet<string> = new Set([
    "/forgot-password",
    "/login",
    "/register",
    "/reset-password",
]);

function signInItems(url: URL): TemplateResult | typeof nothing {
    if (SIGN_IN_PATHS.has(withoutTrailingSlash(url.pathname))) {
        return nothing;
    }
    const query = nextQuery(url);
    const isLearnPage = LEARN_SHOWN && currentSection(url.pathname, LEARN_PATH) !== nothing;
    const registerQuery =
        query === "" && isLearnPage ? `?${new URLSearchParams({ next: LEARN_PATH })}` : query;
    return html`<li>
            <a href="/login${query}" class="lobby-nav-link">${t("nav.log_in")}</a>
        </li>
        <li class="lobby-nav-register">
            <a href="/register${registerQuery}" class="lobby-link-btn outline lobby-small-btn"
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

function skipLink(skipToContent: (event: MouseEvent) => void): TemplateResult {
    return html`<a href="#lobby-spa" class="lobby-skip-link" @click=${skipToContent}
        >${t("nav.skip_to_content")}</a
    >`;
}

export function navTemplate(
    skipToContent: (event: MouseEvent) => void,
    session: Session | undefined,
    url: URL,
    menus: Menus,
): TemplateResult {
    const user = session?.user ?? null;
    return html`${skipLink(skipToContent)}
        <ul class=${session?.user === null ? "lobby-nav-visitor" : nothing}>
            <li>
                <a href="/" class="lobby-brand" aria-label="Ronin"
                    ><span class="lobby-logo" aria-hidden="true"
                        >${logoIcon()}</span
                    ><span class="lobby-wordmark"><span class="lobby-wordmark-name">${santaHat()}Ronin</span> <span class="lobby-beta">${t("nav.beta")}</span></span></a
                >
            </li>
            ${user ? userLinks(url.pathname) : nothing}
            ${session === undefined ? nothing : toolsItems(url.pathname, menus.tools, user !== null)}
        </ul>
        <ul class=${user ? "lobby-account" : nothing}>
            ${languageItem(menus.language)}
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

function learnFooterLink(path: string): TemplateResult | typeof nothing {
    if (!LEARN_SHOWN) {
        return nothing;
    }
    return html`<a href=${LEARN_PATH} aria-current=${currentSection(path, LEARN_PATH)}
        >${t("footer.learn")}</a
    >`;
}

export function footerTemplate(meta: PageMeta, path: string): TemplateResult {
    return html`<div class="footer-content">
        <div class="footer-links">
            <a href="/man" aria-current=${currentPage(path, "/man")}>${t("footer.rules")}</a>
            ${learnFooterLink(path)}
            <a href=${FEEDBACK_URLS[pageLocale()]} target="_blank" rel="noopener">${t("footer.feedback")}</a>
            <a href="/terms" aria-current=${currentPage(path, "/terms")}>${t("footer.terms")}</a>
            <a href="/privacy" aria-current=${currentPage(path, "/privacy")}>${t("footer.privacy")}</a>
        </div>
        <small class="footer-meta">
            <span>&copy; ${meta.currentYear} Ronin</span>
            <span>${versionTemplate(meta)}</span>
        </small>
        ${devLinksTemplate(meta)}
    </div>`;
}

export function noticeTemplate(): TemplateResult {
    return html`<p>${t("common.unsupported_browser")}</p>`;
}
