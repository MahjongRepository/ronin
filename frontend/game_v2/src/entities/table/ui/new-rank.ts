import { type RankCode, rankName } from "@ronin/shared/rank-names";
import { seasonName } from "@ronin/shared/season-name";
import { type TemplateResult, html } from "lit-html";

import { type NewRankDisplay } from "@/entities/table/lib/new-rank";
import { formatDate, t, tParts } from "@/shared/i18n";
import { keepTabInside } from "@/shared/ui";

import { BrushLettering } from "./brush-lettering";
import { type BrushCharacter } from "./brush-strokes";
import { type PanelAction, PanelActions } from "./panel-actions";

const RANK_CHARACTERS: Readonly<Record<RankCode, readonly BrushCharacter[]>> = {
    "1d": ["first", "dan"],
    "1k": ["one", "kyu"],
    "2d": ["two", "dan"],
    "2k": ["two", "kyu"],
    "3d": ["three", "dan"],
    "4d": ["four", "dan"],
    "5d": ["five", "dan"],
    "6d": ["six", "dan"],
    "7d": ["seven", "dan"],
};

function keepTab(event: KeyboardEvent): void {
    if (event.key === "Tab") {
        keepTabInside(event);
    }
}

export function NewRankCertificate(
    { playerName, rank }: NewRankDisplay,
    awardedOn: Date,
    wayOn: PanelAction,
): TemplateResult {
    const greeting = t("ranked.certificate.congratulations", { name: playerName });
    return html`<section class="new-rank" role="dialog" aria-modal="true" aria-label=${greeting} @keydown=${keepTab}>
        ${BrushLettering(RANK_CHARACTERS[rank], "new-rank__lettering", { direction: "row", gap: 60 })}
        <div class="new-rank__award">
            <p class="new-rank__greeting">${greeting}</p>
            <p class="new-rank__grant">${tParts("ranked.certificate.grant", { rank: html`<strong>${rankName(rank)}</strong>` })}</p>
            <p class="new-rank__season">${seasonName()}</p>
        </div>
        <div class="new-rank__foot">
            <span class="new-rank__seal">${BrushLettering(["wave", "person"], "new-rank__seal-lettering", { direction: "column", gap: -60 })}</span>
            <span class="new-rank__signature"><span>Ronin</span><span>${formatDate(awardedOn)}</span></span>
            ${PanelActions([wayOn])}
        </div>
    </section>`;
}
