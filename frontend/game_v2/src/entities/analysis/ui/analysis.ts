import { type TemplateResult, html, nothing } from "lit-html";

import { type AnalysisError } from "@/entities/analysis/model/errors";
import { holdsDrawnTile, shantenGroups } from "@/entities/analysis/model/groups";
import {
    alignedKinds,
    drawNotation,
    sameKind,
    sortedFaces,
} from "@/entities/analysis/model/hand-edits";
import { FlatTile } from "@/entities/tile";
import {
    type AnalysisFace,
    type DiscardEfficiency,
    type HandAnalysis,
    type ImprovingTile,
} from "@/shared/api";
import { type MessageKey, t } from "@/shared/i18n";

const ANALYSIS_OPTIONS = ["alignment", "onlyRegular", "sorted"] as const;

export type AnalysisOption = (typeof ANALYSIS_OPTIONS)[number];
export type AnalysisOptions = Readonly<Record<AnalysisOption, boolean>>;

export interface AnalysisResultProps {
    readonly analysis: HandAnalysis;
    readonly options: AnalysisOptions;
    readonly worseShown: boolean;
    readonly yourDiscard: string | null;
    readonly onWorseShown: (shown: boolean) => void;
    readonly onOption: (option: AnalysisOption, on: boolean) => void;
    readonly onNavigate: (notation: string) => void;
    readonly onDiscard: (hand: readonly AnalysisFace[], face: AnalysisFace) => void;
}

interface RowsView {
    readonly hand: readonly AnalysisFace[];
    readonly aligns: boolean;
    readonly yourDiscard: string | null;
    readonly onNavigate: (notation: string) => void;
    readonly onDiscard: (hand: readonly AnalysisFace[], face: AnalysisFace) => void;
}

const ERROR_MESSAGES: Readonly<Record<AnalysisError, MessageKey>> = {
    invalid_notation: "analysis.error.invalid_notation",
    invalid_tile_count: "analysis.error.invalid_tile_count",
    too_many_copies: "analysis.error.too_many_copies",
    too_many_tiles: "analysis.error.too_many_tiles",
    unavailable: "analysis.error.unavailable",
};

const OPTION_LABELS: Readonly<Record<AnalysisOption, MessageKey>> = {
    alignment: "analysis.option.alignment",
    onlyRegular: "analysis.option.only_regular",
    sorted: "analysis.option.sorted",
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

function TileButton(
    face: AnalysisFace,
    onPress: () => void,
    hint: string | null = null,
): TemplateResult {
    return html`<button
        type="button"
        class="analysis-tile-button"
        title=${hint ?? nothing}
        @click=${onPress}
    >
        ${FlatTile(face)}
    </button>`;
}

function AnalysisHand(
    hand: readonly AnalysisFace[],
    { onDiscard, options }: AnalysisResultProps,
): TemplateResult {
    const discards = holdsDrawnTile(hand);
    const shown = options.sorted ? sortedFaces(hand) : hand;
    const drawnApart = discards && !options.sorted;
    const held = drawnApart ? shown.slice(0, -1) : shown;
    const drawn = drawnApart ? shown.at(-1) : undefined;
    function HandTile(face: AnalysisFace): TemplateResult {
        return discards ? TileButton(face, () => onDiscard(hand, face)) : FlatTile(face);
    }
    return html`<div class="analysis-hand">
        ${held.map((face) => HandTile(face))}${
            drawn === undefined
                ? nothing
                : html`<span class="analysis-hand__drawn">${HandTile(drawn)}</span>`
        }
    </div>`;
}

function AnalysisOptionsBar({ onOption, options }: AnalysisResultProps): TemplateResult {
    function OptionToggle(option: AnalysisOption): TemplateResult {
        function change(event: Event): void {
            if (event.currentTarget instanceof HTMLInputElement) {
                onOption(option, event.currentTarget.checked);
            }
        }
        return html`<label class="analysis-option">
            <input
                type="checkbox"
                name=${option}
                .checked=${options[option]}
                @change=${change}
            />
            <span>${t(OPTION_LABELS[option])}</span>
        </label>`;
    }
    return html`<div class="analysis-options">
        ${ANALYSIS_OPTIONS.map((option) => OptionToggle(option))}
    </div>`;
}

function ImprovingSlot(
    { left, tile }: ImprovingTile,
    onDraw: (tile: AnalysisFace) => void,
): TemplateResult {
    return html`<li class="analysis-tile">
        ${TileButton(tile, () => onDraw(tile), t("analysis.tiles_left", { count: left }))}
    </li>`;
}

function AbsentSlot(kind: AnalysisFace): TemplateResult {
    return html`<li class="analysis-tile analysis-tile--absent" aria-hidden="true">
        ${FlatTile(kind)}
    </li>`;
}

function ImprovingTiles(
    improving: readonly ImprovingTile[],
    aligned: readonly AnalysisFace[] | null,
    onDraw: (tile: AnalysisFace) => void,
): TemplateResult {
    const slots =
        aligned === null
            ? improving.map((entry) => ImprovingSlot(entry, onDraw))
            : aligned.map((kind) => {
                  const entry = improving.find(({ tile }) => tile === kind);
                  return entry === undefined ? AbsentSlot(kind) : ImprovingSlot(entry, onDraw);
              });
    return html`<ul class="analysis-row__improving">
        ${slots}
    </ul>`;
}

type AcceptanceFigures = Pick<DiscardEfficiency, "kinds" | "second_step" | "tiles">;

const AVERAGE_WAIT_SHANTEN = 1;

function secondStepLabel(shanten: number): string {
    return t(
        shanten === AVERAGE_WAIT_SHANTEN
            ? "analysis.average_tenpai_wait"
            : "analysis.two_step_tiles",
    );
}

function secondStepFigure(secondStep: number, tiles: number, shanten: number): string {
    return shanten === AVERAGE_WAIT_SHANTEN ? (secondStep / tiles).toFixed(1) : String(secondStep);
}

function Figures(acceptance: AcceptanceFigures, shanten: number): TemplateResult {
    const { kinds, second_step: secondStep, tiles } = acceptance;
    return html`<span class="analysis-row__figures">${kinds}/${tiles}</span>${
        secondStep === undefined
            ? nothing
            : html`<span class="analysis-row__second-step" title=${secondStepLabel(shanten)}
                  >${secondStepFigure(secondStep, tiles, shanten)}</span
              >`
    }`;
}

function FiguresCaption(acceptance: AcceptanceFigures, shanten: number): TemplateResult {
    const kindsTiles = t("analysis.kinds_tiles");
    const caption =
        acceptance.second_step === undefined
            ? kindsTiles
            : `${kindsTiles} · ${secondStepLabel(shanten)}`;
    return html`<p class="analysis-group__caption">${caption}</p>`;
}

function EfficiencyRow(
    row: DiscardEfficiency,
    aligned: readonly AnalysisFace[] | null,
    { hand, onDiscard, onNavigate, yourDiscard }: RowsView,
): TemplateResult {
    const yours = yourDiscard !== null && sameKind(row.discard, yourDiscard);
    const discard = yours
        ? (hand.find((face) => face === yourDiscard) ?? row.discard)
        : row.discard;
    return html`<li class="analysis-row">
        <span class="analysis-row__discard">
            ${TileButton(discard, () => onDiscard(hand, discard))}
            ${Figures(row, row.shanten)}
            ${
                yours
                    ? html`<span class="analysis-row__yours">${t("analysis.your_discard")}</span>`
                    : nothing
            }
        </span>
        ${ImprovingTiles(row.improving, aligned, (tile) =>
            onNavigate(drawNotation(hand, discard, tile)),
        )}
    </li>`;
}

function EfficiencyRows(rows: readonly DiscardEfficiency[], view: RowsView): TemplateResult {
    const aligned = view.aligns
        ? alignedKinds(rows.map((row) => row.improving.map(({ tile }) => tile)))
        : null;
    return html`${FiguresCaption(rows[0], rows[0].shanten)}
        <ol class="analysis-group__rows">
            ${rows.map((row) => EfficiencyRow(row, aligned, view))}
        </ol>`;
}

function ShantenGroup(rows: readonly DiscardEfficiency[], view: RowsView): TemplateResult {
    return html`<section class="analysis-group">
        <h2 class="analysis-group__title">${shantenLabel(rows[0].shanten)}</h2>
        ${EfficiencyRows(rows, view)}
    </section>`;
}

function WorseGroup(
    rows: readonly DiscardEfficiency[],
    view: RowsView,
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
        ${worseShown ? EfficiencyRows(rows, view) : nothing}
    </section>`;
}

function Efficiency(props: AnalysisResultProps): TemplateResult {
    const { analysis, onNavigate, options } = props;
    const mode = options.onlyRegular ? analysis.regular : analysis.all;
    const view: RowsView = {
        aligns: options.alignment,
        hand: analysis.hand,
        onDiscard: props.onDiscard,
        onNavigate,
        yourDiscard: props.yourDiscard,
    };
    if (mode.kind === "draws") {
        return html`<section class="analysis-group">
            <h2 class="analysis-group__title">${shantenLabel(mode.shanten)}</h2>
            ${FiguresCaption(mode, mode.shanten)}
            <div class="analysis-row analysis-row--draws">
                <span class="analysis-row__discard">${Figures(mode, mode.shanten)}</span>
                ${ImprovingTiles(mode.improving, null, (tile) =>
                    onNavigate(drawNotation(analysis.hand, null, tile)),
                )}
            </div>
        </section>`;
    }
    const { best, worse } = shantenGroups(mode.discards);
    return html`${
        mode.shanten < 0
            ? html`<p class="analysis-result__complete">${shantenLabel(mode.shanten)}</p>`
            : nothing
    }
    ${ShantenGroup(best, view)} ${WorseGroup(worse, view, props)}`;
}

export function AnalysisResult(props: AnalysisResultProps): TemplateResult {
    const { analysis } = props;
    return html`<section class="analysis-result">
        ${AnalysisHand(analysis.hand, props)} ${AnalysisOptionsBar(props)} ${Efficiency(props)}
    </section>`;
}

export function AnalysisErrorMessage(error: AnalysisError): TemplateResult {
    return html`<p class="analysis-error" role="alert">${t(ERROR_MESSAGES[error])}</p>`;
}
