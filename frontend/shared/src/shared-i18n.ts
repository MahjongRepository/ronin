import { type LoadedCatalogs, createLateTranslator } from "./i18n";
import { type Locale } from "./locale";
import type en from "./locales/en.json";

const catalogs: LoadedCatalogs = {};

export type MessageKey = keyof typeof en;

export const { isMessageKey, t } = createLateTranslator<MessageKey>(catalogs);

/** Each app brings the shared texts with its own: the game all languages at once, the lobby one at a time. */
export function provideSharedTexts(locale: Locale, texts: LoadedCatalogs[Locale]): void {
    catalogs[locale] = texts;
}
