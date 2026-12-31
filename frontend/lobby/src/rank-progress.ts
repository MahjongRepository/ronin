import { rankName } from "@ronin/shared/rank-names";
import { type TemplateResult, html, nothing } from "lit-html";

import { formatNumber, t } from "@/i18n";
import { type RankProgress } from "@/lobby/ranked";
import { barTemplate } from "@/progress-bar";

function progressText({ neededUnlessHighest, points, rank }: RankProgress): string {
    const shown = { points: formatNumber(points), rank: rankName(rank) };
    return neededUnlessHighest === null
        ? t("ranked.progress", shown)
        : t("ranked.progress_to_next", { ...shown, needed: formatNumber(neededUnlessHighest) });
}

export function rankProgressTemplate(progress: RankProgress): TemplateResult {
    const { neededUnlessHighest, points } = progress;
    return html`<span class="lobby-ranked-progress">
        <span class="lobby-ranked-rank"
            >${progressText(progress)}</span
        >
        ${neededUnlessHighest === null ? nothing : barTemplate(points, neededUnlessHighest)}
    </span>`;
}
