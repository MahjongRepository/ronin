import { createTranslator } from "@ronin/shared/i18n";

import en from "@/learn/locales/en.json";
import ja from "@/learn/locales/ja.json";
import ru from "@/learn/locales/ru.json";

type MessageKey = keyof typeof en;

const { t, tParts } = createTranslator({ en, ja, ru });

export { t, tParts };
export type { MessageKey };
