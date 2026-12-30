import { type TemplateResult, nothing } from "lit-html";

import { pageLocale } from "@/i18n";
import { announcementBoxTemplate } from "@/tournament/frame-ui";
import { type TournamentState, shownDescription } from "@/tournament/state";
import { isUpcoming, toEpochDate } from "@/tournaments/start";

/** What everyone reads on top of a tournament that has not started: when it does and the owner's description. */
export function announcementTemplate({
    finishedAt,
    settings,
}: TournamentState): TemplateResult | typeof nothing {
    const startsAt = toEpochDate(settings?.starts_at ?? null);
    if (settings === null || startsAt === null || !isUpcoming(startsAt, finishedAt)) {
        return nothing;
    }
    return announcementBoxTemplate(startsAt, shownDescription(settings.description, pageLocale()));
}
