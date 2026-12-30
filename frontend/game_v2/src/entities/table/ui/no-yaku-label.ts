import { type TemplateResult, html } from "lit-html";

import { t } from "@/shared/i18n";

/** The small label over the one wait tile it speaks of, on two lines where the words allow it. */
export function NoYakuLabel(): TemplateResult {
    return html`<div class="board-no-yaku"><span class="board-no-yaku__words">${t("game.board.no_yaku")}</span></div>`;
}
