import { type TemplateResult, nothing } from "lit-html";

import { pageLocale } from "@/i18n";
import { announcementBoxTemplate } from "@/tournament/frame-ui";
import { type TournamentState, hasStarted, shownDescription } from "@/tournament/state";
import { toEpochDate } from "@/tournaments/start";

/** What everyone reads on top of a tournament that has not started: when it does and the owner's description. */
export function announcementTemplate(state: TournamentState): TemplateResult | typeof nothing {
    const { settings } = state;
    if (settings === null || hasStarted(state)) {
        return nothing;
    }
    return announcementBoxTemplate(
        toEpochDate(settings.starts_at),
        shownDescription(settings.description, pageLocale()),
    );
}
