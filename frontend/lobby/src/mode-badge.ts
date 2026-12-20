import { type TemplateResult, html, nothing } from "lit-html";

import { type GameMode } from "@/game-modes";
import { t } from "@/i18n";

export function modeBadgeTemplate(mode: GameMode | null): TemplateResult | typeof nothing {
    if (mode === null || mode.badgeKey === null) {
        return nothing;
    }
    return html`<span class="mode-badge">${t(mode.badgeKey)}</span>`;
}
