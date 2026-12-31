import { seasonName } from "@ronin/shared/season-name";

import { t } from "@/i18n";

export function seasonHint(): string {
    return t("ranked.season_hint", { season: seasonName() });
}
