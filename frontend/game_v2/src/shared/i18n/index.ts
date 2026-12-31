import { createTranslator } from "@ronin/shared/i18n";
import { type Locale } from "@ronin/shared/locale";
import { switchLocale } from "@ronin/shared/locale-switch";
import sharedEn from "@ronin/shared/locales/en.json";
import sharedJa from "@ronin/shared/locales/ja.json";
import sharedRu from "@ronin/shared/locales/ru.json";
import { provideSharedTexts } from "@ronin/shared/shared-i18n";

import en from "./locales/en.json";
import ja from "./locales/ja.json";
import ru from "./locales/ru.json";

type MessageKey = keyof typeof en;

const { isMessageKey, t, tParts } = createTranslator({ en, ja, ru });
provideSharedTexts("en", sharedEn);
provideSharedTexts("ja", sharedJa);
provideSharedTexts("ru", sharedRu);

function applyPageLocale(locale: Locale): void {
    switchLocale(locale);
    document.title = t("game.page.title");
}

export { formatDate, formatList, formatNumber } from "@ronin/shared/format";
export { I18nError, reportI18nError } from "@ronin/shared/i18n";
export { LANGUAGE_NAMES, LOCALES, isLocale, pageLocale, resolveLocale } from "@ronin/shared/locale";
export type { Locale } from "@ronin/shared/locale";
export {
    WIND_LETTERS,
    WIND_SCRIPT_KEY,
    WIND_SCRIPT_LANGS,
    applyWindScript,
    pageWindScript,
    restoreWindScript,
    windScriptsOf,
} from "@ronin/shared/winds";
export type { WindScript } from "@ronin/shared/winds";
export { applyPageLocale, isMessageKey, t, tParts };
export type { MessageKey };
