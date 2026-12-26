import { type Part, createTranslator, reportI18nError } from "@ronin/shared/i18n";
import { type TemplateResult } from "lit-html";

import en from "@/achievements/locales/en.json";
import ja from "@/achievements/locales/ja.json";
import ru from "@/achievements/locales/ru.json";

type MessageKey = keyof typeof en;

const { isMessageKey, t, tParts } = createTranslator({ en, ja, ru });

type CatalogueText = "condition" | "group" | "group_about" | "name" | "series";

function catalogueText(text: CatalogueText, id: number): string {
    const key = `${text}.${id}`;
    if (isMessageKey(key)) {
        return t(key);
    }
    reportI18nError(key, "unknown achievement id");
    return t("achievements.unknown", { id: String(id) });
}

function conditionNamesParts(id: number): boolean {
    const key = `condition.${id}`;
    return isMessageKey(key) && en[key].includes("{parts}");
}

function conditionWithParts(id: number, parts: TemplateResult): Part[] {
    const key = `condition.${id}`;
    return isMessageKey(key) ? tParts(key, { parts }) : [catalogueText("condition", id)];
}

export { catalogueText, conditionNamesParts, conditionWithParts, t, tParts };
export type { MessageKey };
