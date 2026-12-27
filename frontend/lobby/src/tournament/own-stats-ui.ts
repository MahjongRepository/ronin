import { type TemplateResult, html, nothing } from "lit-html";

import { FOUR_PLAYER } from "@/game-modes";
import { t } from "@/i18n";
import { loadFailedTemplate } from "@/list-loading";
import { guestWarning, totalsLoadingTemplate, totalsTemplate } from "@/stats/ui";
import { type OwnStats } from "@/tournament/own-stats";

function answerTemplate({ answer, loadFailed }: OwnStats): TemplateResult | typeof nothing {
    if (answer === null) {
        return loadFailed ? nothing : totalsLoadingTemplate();
    }
    switch (answer.kind) {
        case "guest": {
            return guestWarning();
        }
        case "none": {
            return html`<div class="lobby-empty lobby-empty--boxed">
                <p class="lobby-empty-title">${t("tournament.stats.empty")}</p>
            </div>`;
        }
        case "played": {
            return html`<div class="stats-category">${totalsTemplate(answer.totals, FOUR_PLAYER)}</div>`;
        }
    }
}

export function ownStatsTemplate(stats: OwnStats, refresh: () => void): TemplateResult {
    return html`
        ${stats.loadFailed ? loadFailedTemplate("tournament.stats.load_failed", refresh) : nothing}
        ${answerTemplate(stats)}
    `;
}
