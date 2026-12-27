import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { supportsBoardCss } from "@ronin/shared/browser-support";
import { type Locale } from "@ronin/shared/locale";
import { switchLocale } from "@ronin/shared/locale-switch";
import { servedRelease } from "@ronin/shared/replaced-release";
import { linkClickedInPlace } from "@ronin/shared/router";
import { clearAllGameSessions } from "@ronin/shared/session-storage";
import { nothing, render } from "lit-html";

import {
    type AccountMenu,
    type Menu,
    type Menus,
    SETTINGS_PATH,
    footerTemplate,
    navTemplate,
    noticeTemplate,
    withoutTrailingSlash,
} from "@/app/chrome-ui";
import { type PageMeta, readCsrfToken } from "@/app/page-meta";
import { askQuestion } from "@/app/question";
import { type Session } from "@/app/session";
import { LOCALES, languageIsLoaded, loadLanguage, pageLocale, t } from "@/i18n";
import { registerDialogDismissal } from "@/lobby-dialog";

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

function hasNewAchievements(session: Session | undefined): boolean {
    return session?.user?.hasNewAchievements ?? false;
}

function prepareLogout(event: SubmitEvent): void {
    clearAllGameSessions();
    const form = event.currentTarget;
    const input = form instanceof HTMLFormElement ? form.elements.namedItem("csrf_token") : null;
    if (input instanceof HTMLInputElement) {
        input.value = readCsrfToken();
    }
}

const achievementSetting = achievementSettingStore();

type MenuName = keyof Menus;

const MENU_PARTS: Readonly<Record<MenuName, { readonly root: string; readonly toggle: string }>> = {
    account: { root: ".lobby-account-menu", toggle: ".lobby-account-toggle" },
    language: { root: ".lobby-language-menu", toggle: ".lobby-language-toggle" },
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

async function tryLoadingLanguage(locale: Locale): Promise<boolean> {
    try {
        await loadLanguage(locale);
        return true;
    } catch (error: unknown) {
        console.error(`language ${locale} not loaded`, error);
        return false;
    }
}

function loadOtherLanguages(): void {
    for (const locale of LOCALES) {
        if (!languageIsLoaded(locale)) {
            void tryLoadingLanguage(locale);
        }
    }
}

function askToReloadForLanguage(locale: Locale): void {
    askQuestion({
        confirm: t("common.reload"),
        detail: t("nav.language_outdated.detail"),
        onConfirm: () => {
            switchLocale(locale);
            window.location.reload();
        },
        refuse: t("common.cancel"),
        title: t("nav.language_failed.title"),
    });
}

export function startChrome(
    mounts: ChromeMounts,
    meta: PageMeta,
    { onLanguageSwitched, openSettings }: ChromeCallbacks,
    seededSession: Session | null,
): Chrome {
    let session: Session | undefined = seededSession ?? undefined;
    let openMenu: MenuName | null = null;
    let languageChoice = 0;
    let dialogsDismissed = 0;
    registerDialogDismissal(() => {
        dialogsDismissed += 1;
    });
    mounts.content.tabIndex = -1;

    function setOpenMenu(name: MenuName | null): void {
        openMenu = name;
        drawChrome();
        if (name === "language") {
            loadOtherLanguages();
        }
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
        const { newDot, shown } = achievementSetting.load();
        const menu = {
            ...menuOf("account"),
            marksNewAchievements: shown && newDot,
            prepareLogout,
            showsAchievements: shown,
        };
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

    function skipToContent(event: MouseEvent): void {
        event.preventDefault();
        mounts.content.focus();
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
            navTemplate(skipToContent, session, url, {
                account: accountMenu(),
                language: { ...menuOf("language"), choose: switchLanguage },
                tools: menuOf("tools"),
            }),
            mounts.nav,
        );
        render(footerTemplate(meta, url.pathname), mounts.footer);
        if (mounts.notice) {
            mounts.notice.hidden = supportsBoardCss();
            render(noticeTemplate(), mounts.notice);
        }
    }

    function askToRetryLanguage(locale: Locale): void {
        askQuestion({
            confirm: t("current_games.retry"),
            detail: t("nav.language_failed.detail"),
            harmless: true,
            onConfirm: () => switchLanguage(locale),
            refuse: t("common.cancel"),
            title: t("nav.language_failed.title"),
        });
    }

    async function switchOnceLoaded(locale: Locale): Promise<void> {
        const choice = languageChoice;
        const dismissedBefore = dialogsDismissed;
        const loaded = await tryLoadingLanguage(locale);
        const release = loaded ? "same" : await servedRelease();
        if (choice !== languageChoice) {
            return;
        }
        if (loaded) {
            switchLanguage(locale);
            return;
        }
        const leftForAnotherPageOrGame = dialogsDismissed !== dismissedBefore;
        if (leftForAnotherPageOrGame) {
            return;
        }
        if (release === "newer") {
            askToReloadForLanguage(locale);
        } else {
            askToRetryLanguage(locale);
        }
    }

    function switchLanguage(locale: Locale): void {
        languageChoice += 1;
        if (!languageIsLoaded(locale)) {
            void switchOnceLoaded(locale);
            return;
        }
        if (locale !== pageLocale()) {
            switchLocale(locale);
            renderChrome();
            onLanguageSwitched();
        }
    }

    document.addEventListener("click", closeOnOutsideClick);
    return {
        render: renderChrome,
        showSession(loaded) {
            const shown = session;
            session = loaded;
            if (!isSameAccount(shown, loaded)) {
                renderChrome();
            } else if (hasNewAchievements(shown) !== hasNewAchievements(loaded)) {
                drawChrome();
            }
        },
        switchLanguage,
    };
}
