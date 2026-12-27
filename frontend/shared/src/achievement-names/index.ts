import { createTranslator, reportI18nError } from "@ronin/shared/i18n";

import en from "./locales/en.json";
import ja from "./locales/ja.json";
import ru from "./locales/ru.json";

const { isMessageKey, t } = createTranslator({ en, ja, ru });

export function achievementName(id: number): string {
    const key = `name.${id}`;
    if (isMessageKey(key)) {
        return t(key);
    }
    reportI18nError(key, "unknown achievement id");
    return t("name.unknown", { id: String(id) });
}
