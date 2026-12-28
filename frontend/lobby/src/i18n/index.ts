import { type LoadedCatalogs, createLateTranslator } from "@ronin/shared/i18n";
import { type Locale } from "@ronin/shared/locale";
import sharedEnUrl from "@ronin/shared/locales/en.json?url";
import sharedJaUrl from "@ronin/shared/locales/ja.json?url";
import sharedRuUrl from "@ronin/shared/locales/ru.json?url";
import { provideSharedTexts } from "@ronin/shared/shared-i18n";

import type en from "@/i18n/locales/en.json";
import lobbyEnUrl from "@/i18n/locales/en.json?url";
import lobbyJaUrl from "@/i18n/locales/ja.json?url";
import lobbyRuUrl from "@/i18n/locales/ru.json?url";

type MessageKey = keyof typeof en;

interface LanguageUrls {
    readonly lobby: string;
    readonly shared: string;
}

const LANGUAGE_URLS: Readonly<Record<Locale, LanguageUrls>> = {
    en: { lobby: lobbyEnUrl, shared: sharedEnUrl },
    ja: { lobby: lobbyJaUrl, shared: sharedJaUrl },
    ru: { lobby: lobbyRuUrl, shared: sharedRuUrl },
};

const catalogs: LoadedCatalogs = {};
const { isMessageKey, t, tParts } = createLateTranslator<MessageKey>(catalogs);

function languageIsLoaded(locale: Locale): boolean {
    return catalogs[locale] !== undefined;
}

function provideLanguage(
    locale: Locale,
    lobby: LoadedCatalogs[Locale],
    shared: LoadedCatalogs[Locale],
): void {
    provideSharedTexts(locale, shared);
    catalogs[locale] = lobby;
}

const REUSING_PRELOAD: RequestInit = import.meta.env.DEV
    ? {}
    : { credentials: "include", mode: "no-cors" };

async function requestTexts(url: string, init?: RequestInit): Promise<LoadedCatalogs[Locale]> {
    const response = await fetch(url, init);
    if (!response.ok) {
        throw new Error(`${url} answered ${String(response.status)}`);
    }
    return (await response.json()) as LoadedCatalogs[Locale];
}

/** Take the page's preload; Safari hands out a preload that failed again and again, so the second try passes it by. */
async function fetchTexts(url: string): Promise<LoadedCatalogs[Locale]> {
    try {
        return await requestTexts(url, REUSING_PRELOAD);
    } catch (error: unknown) {
        console.warn("Asking for the texts again:", error);
        return requestTexts(url);
    }
}

async function requestLanguage(locale: Locale): Promise<void> {
    const urls = LANGUAGE_URLS[locale];
    const [lobby, shared] = await Promise.all([fetchTexts(urls.lobby), fetchTexts(urls.shared)]);
    provideLanguage(locale, lobby, shared);
}

const loadsInFlight = new Map<Locale, Promise<void>>();

/**
 * Load the texts every lobby page draws from; no page may translate before its language's are here. They are data and
 * not a module, because Chromium remembers a module that failed to load, so a second try would fail at once.
 */
function loadLanguage(locale: Locale): Promise<void> {
    const pending = loadsInFlight.get(locale);
    if (pending !== undefined) {
        return pending;
    }
    const load = requestLanguage(locale).finally(() => loadsInFlight.delete(locale));
    loadsInFlight.set(locale, load);
    return load;
}

export {
    formatDate,
    formatDateTime,
    formatList,
    formatNumber,
    formatTime,
} from "@ronin/shared/format";
export { I18nError, reportI18nError } from "@ronin/shared/i18n";
export { LOCALES, isLocale, pageLocale } from "@ronin/shared/locale";
export type { Locale } from "@ronin/shared/locale";
export { isMessageKey, languageIsLoaded, loadLanguage, provideLanguage, t, tParts };
export type { MessageKey };
