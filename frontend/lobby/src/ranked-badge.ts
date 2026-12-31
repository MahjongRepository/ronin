import { type TemplateResult, html } from "lit-html";

import { t } from "@/i18n";

export function rankedBadge(): TemplateResult {
    return html`<span class="game-badge game-badge--ranked"
        ><svg class="game-badge-icon" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.25">
            <path d="m3.5 8 4.5-4.5L12.5 8M3.5 13 8 8.5l4.5 4.5" /></svg
        >${t("ranked.badge")}</span
    >`;
}
