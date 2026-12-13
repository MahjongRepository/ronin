import { type TemplateResult, html } from "lit-html";

import { t } from "@/shared/i18n";

import { WallTileIcon } from "./center-count-icons";
import { HonbaStickIcon } from "./honba-stick-icon";
import { RiichiStickIcon } from "./riichi-stick-icon";

/**
 * The centre's three counters drawn large with sample figures, each beside what it counts: the help's key to a centre
 * too small on a phone to name them, whose titles a touch screen never shows.
 */
export function CenterCountsLegend(): TemplateResult {
    const rows: readonly [TemplateResult, string, string][] = [
        [WallTileIcon(), "66", t("game.help.wall")],
        [HonbaStickIcon(), "1", t("game.help.honba")],
        [RiichiStickIcon(), "2", t("game.help.riichi")],
    ];
    return html`<dl class="counts-legend">
        ${rows.map(
            ([icon, figure, text]) => html`<div class="counts-legend__row">
                <dt class="counts-legend__sample" aria-hidden="true">${icon}<span class="counts-legend__figure">${figure}</span></dt>
                <dd>${text}</dd>
            </div>`,
        )}
    </dl>`;
}
