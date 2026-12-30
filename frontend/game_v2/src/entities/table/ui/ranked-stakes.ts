import { type TemplateResult, html, nothing } from "lit-html";

import { type PlaceStake, type RankedStakesDisplay } from "@/entities/table/lib/ranked";
import { t } from "@/shared/i18n";

function StakeCell({ isUp, place, result }: PlaceStake): TemplateResult {
    return html`<div class=${isUp ? "ranked-stakes__place ranked-stakes__place--up" : "ranked-stakes__place"}>
        <dt>${place}</dt><dd>${result}</dd>
    </div>`;
}

export function RankedStakes(stakes: RankedStakesDisplay): TemplateResult {
    if (stakes.kind === "guest") {
        return html`<p class="ranked-stakes ranked-stakes__note">${t("ranked.guest_note")}</p>`;
    }
    const { dropWarning, now, placesUnlessLastDrops } = stakes;
    return html`<div class="ranked-stakes">
        ${dropWarning === null ? nothing : html`<p class="ranked-stakes__note ranked-stakes__note--warning">${dropWarning}</p>`}
        <dl class="ranked-stakes__places">
            <div class="ranked-stakes__place ranked-stakes__place--now">
                <dt>${t("ranked.place.now")}</dt><dd>${now}</dd>
            </div>
            ${placesUnlessLastDrops.map(StakeCell)}
        </dl>
    </div>`;
}
