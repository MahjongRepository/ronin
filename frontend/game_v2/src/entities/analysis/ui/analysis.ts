import { type TemplateResult, html, nothing } from "lit-html";

import { type AnalysisError } from "@/entities/analysis/model/errors";
import { holdsDrawnTile, shantenGroups } from "@/entities/analysis/model/groups";
import { tenhouAnalysisUrl } from "@/entities/analysis/model/notation";
import { Tile } from "@/entities/tile";
import {
    type AnalysisFace,
    type DiscardEfficiency,
    type HandAnalysis,
    type ImprovingTile,
} from "@/shared/api";
import { type MessageKey, t, tParts } from "@/shared/i18n";

export interface AnalysisResultProps {
    readonly analysis: HandAnalysis;
    readonly notation: string;
    readonly worseShown: boolean;
    readonly onWorseShown: (shown: boolean) => void;
}

const ERROR_MESSAGES: Readonly<Record<AnalysisError, MessageKey>> = {
    invalid_notation: "analysis.error.invalid_notation",
    invalid_tile_count: "analysis.error.invalid_tile_count",
    too_many_copies: "analysis.error.too_many_copies",
    too_many_tiles: "analysis.error.too_many_tiles",
    unavailable: "analysis.error.unavailable",
};

function shantenLabel(shanten: number): string {
    if (shanten < 0) {
        return t("analysis.complete");
    }
    if (shanten === 0) {
        return t("analysis.tenpai");
    }
    return t("analysis.shanten", { count: shanten });
}

function AnalysisHand(hand: readonly AnalysisFace[]): TemplateResult {
    const drawnApart = holdsDrawnTile(hand);
    const held = drawnApart ? hand.slice(0, -1) : hand;
    const drawn = drawnApart ? hand.at(-1) : undefined;
    return html`<div class="analysis-hand">
        ${held.map((face) => Tile(face, "face"))}${
            drawn === undefined
                ? nothing
                : html`<span class="analysis-hand__drawn">${Tile(drawn, "face")}</span>`
        }
    </div>`;
}

function ImprovingTiles(improving: readonly ImprovingTile[]): TemplateResult {
    return html`<ul class="analysis-row__improving">
        ${improving.map(
            ({ left, tile }) =>
                html`<li class="analysis-tile">
                    ${Tile(tile, "face")}<span class="analysis-tile__left">${left}</span>
                </li>`,
        )}
    </ul>`;
}

function Acceptance(kinds: number, tiles: number): TemplateResult {
    return html`<span class="analysis-row__acceptance">
        <span class="analysis-row__figures">${kinds}/${tiles}</span>
        <span class="analysis-row__caption">${t("analysis.kinds_tiles")}</span>
    </span>`;
}

function EfficiencyRow(row: DiscardEfficiency): TemplateResult {
    return html`<li class="analysis-row">
        <span class="analysis-row__discard">${Tile(row.discard, "face")}</span>
        ${Acceptance(row.kinds, row.tiles)} ${ImprovingTiles(row.improving)}
    </li>`;
}

function ShantenGroup(rows: readonly DiscardEfficiency[]): TemplateResult {
    return html`<section class="analysis-group">
        <h2 class="analysis-group__title">${shantenLabel(rows[0].shanten)}</h2>
        <ol class="analysis-group__rows">
            ${rows.map((row) => EfficiencyRow(row))}
        </ol>
    </section>`;
}

function WorseGroup(
    rows: readonly DiscardEfficiency[],
    { onWorseShown, worseShown }: AnalysisResultProps,
): TemplateResult | typeof nothing {
    if (rows.length === 0) {
        return nothing;
    }
    function toggle(event: Event): void {
        if (event.currentTarget instanceof HTMLInputElement) {
            onWorseShown(event.currentTarget.checked);
        }
    }
    return html`<section class="analysis-group analysis-group--worse">
        <label class="analysis-group__toggle">
            <input type="checkbox" .checked=${worseShown} @change=${toggle} />
            <span class="analysis-group__title">${shantenLabel(rows[0].shanten)}</span>
            <span class="analysis-group__count">
                ${t("analysis.discard_count", { count: rows.length })}
            </span>
        </label>
        ${
            worseShown
                ? html`<ol class="analysis-group__rows">
                  ${rows.map((row) => EfficiencyRow(row))}
              </ol>`
                : nothing
        }
    </section>`;
}

function Efficiency(props: AnalysisResultProps): TemplateResult {
    const mode = props.analysis.all;
    if (mode.kind === "draws") {
        return html`<section class="analysis-group">
            <h2 class="analysis-group__title">${shantenLabel(mode.shanten)}</h2>
            <div class="analysis-row analysis-row--draws">
                ${Acceptance(mode.kinds, mode.tiles)} ${ImprovingTiles(mode.improving)}
            </div>
        </section>`;
    }
    const { best, worse } = shantenGroups(mode.discards);
    return html`${
        mode.shanten < 0
            ? html`<p class="analysis-result__complete">${shantenLabel(mode.shanten)}</p>`
            : nothing
    }
    ${ShantenGroup(best)} ${WorseGroup(worse, props)}`;
}

function TenhouLink(notation: string): TemplateResult {
    const site = html`<a href=${tenhouAnalysisUrl(notation)} target="_blank" rel="noopener"
        >tenhou.net</a
    >`;
    return html`<p class="analysis-result__tenhou">${tParts("analysis.tenhou", { site })}</p>`;
}

export function AnalysisResult(props: AnalysisResultProps): TemplateResult {
    return html`<section class="analysis-result">
        ${AnalysisHand(props.analysis.hand)} ${Efficiency(props)}
        <p class="analysis-result__legend">${t("analysis.legend")}</p>
        ${TenhouLink(props.notation)}
    </section>`;
}

export function AnalysisErrorMessage(error: AnalysisError): TemplateResult {
    return html`<p class="analysis-error" role="alert">${t(ERROR_MESSAGES[error])}</p>`;
}
