import { createTranslator, reportI18nError } from "@ronin/shared/i18n";

import en from "@/achievements/locales/en.json";
import ja from "@/achievements/locales/ja.json";
import ru from "@/achievements/locales/ru.json";

type MessageKey = keyof typeof en;

const { isMessageKey, t, tParts } = createTranslator({ en, ja, ru });

type CatalogueText = "condition" | "group" | "name" | "series";

function catalogueText(text: CatalogueText, id: number): string {
    const key = `${text}.${id}`;
    if (isMessageKey(key)) {
        return t(key);
    }
    reportI18nError(key, "unknown achievement id");
    return t("achievements.unknown", { id: String(id) });
}

export { catalogueText, t, tParts };
export type { MessageKey };
