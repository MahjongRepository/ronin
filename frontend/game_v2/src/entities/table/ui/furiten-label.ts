import { type TemplateResult, html } from "lit-html";

import { t } from "@/shared/i18n";

export function FuritenLabel(): TemplateResult {
    return html`<span class="board-furiten-label">${t("game.board.furiten")}</span>`;
}
