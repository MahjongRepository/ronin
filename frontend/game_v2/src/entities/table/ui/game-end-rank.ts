import { type TemplateResult, html, nothing } from "lit-html";
import { styleMap } from "lit-html/directives/style-map.js";

import { type GameEndRankDisplay } from "@/entities/table/lib/game-end-rank";
import { tParts } from "@/shared/i18n";

function share(value: number): string {
    return `${String(value * 100)}%`;
}

function RankBar({
    barShareAfter,
    barShareBefore,
    tone,
}: GameEndRankDisplay): TemplateResult | typeof nothing {
    const isNewBar = tone === "up" || tone === "down";
    const leftOnOldBar = tone === "up" ? 1 : barShareBefore;
    const oldBar =
        isNewBar && barShareBefore !== null && leftOnOldBar !== null
            ? html`<span
                  class="rank-result__track rank-result__track--old"
                  style=${styleMap({ "--from": share(barShareBefore), "--to": share(leftOnOldBar) })}
              ></span>`
            : nothing;
    const shownBar =
        barShareAfter === null
            ? nothing
            : html`<span
                  class="rank-result__track"
                  style=${styleMap({
                      "--from": share(isNewBar ? 0 : (barShareBefore ?? barShareAfter)),
                      "--to": share(barShareAfter),
                  })}
              ></span>`;
    return html`${oldBar}${shownBar}`;
}

export function GameEndRank(display: GameEndRankDisplay): TemplateResult {
    const { afterUnlessSame, before, newStakes, noteUnlessSettled, title, tone } = display;
    const classes = `rank-result rank-result--${tone}${noteUnlessSettled === null ? "" : " rank-result--awaited"}`;
    const progress =
        afterUnlessSame === null
            ? before
            : html`${before} <span class="rank-result__now">${tParts("ranked.result.now", {
                  after: html`<span class="rank-result__after">${afterUnlessSame}</span>`,
              })}</span>`;
    return html`<section class=${classes}>
        ${noteUnlessSettled === null ? nothing : html`<p class="rank-result__awaiting">${noteUnlessSettled}</p>`}
        <h3 class="rank-result__title">${title}</h3>
        <p class="rank-result__progress">${progress}</p>
        <div class="rank-result__bar" aria-hidden="true">${RankBar(display)}</div>
        ${newStakes === null ? nothing : html`<p class="rank-result__new-stakes">${newStakes}</p>`}
    </section>`;
}
