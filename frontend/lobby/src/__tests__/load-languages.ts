import sharedEn from "@ronin/shared/locales/en.json";
import sharedJa from "@ronin/shared/locales/ja.json";
import sharedRu from "@ronin/shared/locales/ru.json";

import { provideLanguage } from "@/i18n";
import en from "@/i18n/locales/en.json";
import ja from "@/i18n/locales/ja.json";
import ru from "@/i18n/locales/ru.json";

provideLanguage("en", en, sharedEn);
provideLanguage("ja", ja, sharedJa);
provideLanguage("ru", ru, sharedRu);
