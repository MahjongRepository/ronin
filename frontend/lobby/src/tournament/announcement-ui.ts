import { type TemplateResult, html, nothing } from "lit-html";

import { formatZonedDateTime, pageLocale, t } from "@/i18n";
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
    const description = shownDescription(settings.description, pageLocale());
    return html`<section class="tournament-announcement">
        <time datetime=${startsAt.toISOString()}>${t("tournament.starts_on", { date: formatZonedDateTime(startsAt) })}</time>
        ${
            description === null
                ? nothing
                : html`<p class="tournament-description" lang=${description.locale}>${description.text}</p>`
        }
    </section>`;
}
