import { type TemplateResult, html } from "lit-html";

import { t } from "@/shared/i18n";

export function FuritenLabel(): TemplateResult {
    return html`<span class="board-wait-label board-wait-label--furiten">${t("game.board.furiten")}</span>`;
}

export function NoYakuLabel(): TemplateResult {
    return html`<span class="board-wait-label board-wait-label--no-yaku">${t("game.board.no_yaku")}</span>`;
}
