import { type TemplateResult, html } from "lit-html";

import { type PlaceStake, type RankedStakesDisplay } from "@/entities/table/lib/ranked";
import { t } from "@/shared/i18n";

function StakeCell({ change, place, result }: PlaceStake): TemplateResult {
    return html`<div class="ranked-stakes__place ${change === null ? "" : `ranked-stakes__place--${change}`}">
        <dt>${place}</dt><dd>${result}</dd>
    </div>`;
}

export function RankedStakes({ now, places }: RankedStakesDisplay): TemplateResult {
    return html`<dl class="ranked-stakes">
        <div class="ranked-stakes__place ranked-stakes__place--now">
            <dt>${t("ranked.place.now")}</dt><dd>${now}</dd>
        </div>
        ${places.map(StakeCell)}
    </dl>`;
}
