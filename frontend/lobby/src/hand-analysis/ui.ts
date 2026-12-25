import { FlatTile } from "@ronin/shared/flat-tile";
import { type TileFace } from "@ronin/shared/tile-faces";
import { type TemplateResult, html, nothing, render } from "lit-html";
import { live } from "lit-html/directives/live.js";

import { type GameMode } from "@/game-modes";
import { analysisErrorText } from "@/hand-analysis/errors";
import { drawNotation, sortedFaces } from "@/hand-analysis/hand-edits";
import {
    type Acceptance,
    type AnalysisOption,
    type DiscardEfficiency,
    type HandAnalysis,
    type HandAnalysisState,
    type ImprovingTile,
    isYourDiscard,
    shantenGroups,
    shownEfficiency,
} from "@/hand-analysis/state";
import { type MessageKey, formatNumber, t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";

export interface HandAnalysisActions {
    readonly discard: (hand: readonly TileFace[], face: TileFace) => void;
    readonly randomHand: () => void;
    readonly show: (notation: string) => void;
    readonly showWorse: (shown: boolean) => void;
    readonly submit: () => void;
    readonly toggleOption: (option: AnalysisOption) => void;
    readonly type: (notation: string) => void;
}

interface RowsView {
    readonly actions: HandAnalysisActions;
    readonly aligns: boolean;
    readonly hand: readonly TileFace[];
    readonly yourDiscard: string | null;
}

const TITLES: Readonly<Record<GameMode["gameType"], MessageKey>> = {
    hanchan: "analysis.title",
    sanma_hanchan: "analysis.title_sanma",
};

const OPTION_LABELS: readonly (readonly [AnalysisOption, MessageKey])[] = [
    ["alignment", "analysis.option.alignment"],
    ["onlyRegular", "analysis.option.only_regular"],
    ["sorted", "analysis.option.sorted"],
];

const LOADING_ROWS = 6;
const AVERAGED_SHANTEN = 1;

function shantenText(shanten: number): string {
    if (shanten < 0) {
        return t("analysis.complete");
    }
    return shanten === 0 ? t("analysis.tenpai") : t("analysis.shanten", { count: shanten });
}

function tileButton(face: TileFace, press: () => void, hint?: string): TemplateResult {
    return html`<button
        type="button"
        class="analysis-tile-button"
        title=${hint ?? nothing}
        @click=${press}
    >
        ${FlatTile(face)}
    </button>`;
}

function formTemplate(state: HandAnalysisState, actions: HandAnalysisActions): TemplateResult {
    function submit(event: SubmitEvent): void {
        event.preventDefault();
        actions.submit();
    }
    function type({ currentTarget }: Event): void {
        if (currentTarget instanceof HTMLInputElement) {
            actions.type(currentTarget.value);
        }
    }
    return html`<form class="analysis-form" @submit=${submit}>
        <label for="analysis-hand-input">${t("analysis.input.label")}</label>
        <input
            type="text"
            id="analysis-hand-input"
            name="q"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            aria-describedby="analysis-hand-hint"
            placeholder="19m19p19s1234567z5p"
            .value=${live(state.notation)}
            @input=${type}
        />
        <button type="submit">${t("analysis.calculate")}</button>
        <button type="button" class="secondary analysis-random" @click=${actions.randomHand}>
            ${t("analysis.random")}
        </button>
        <p class="analysis-form-hint" id="analysis-hand-hint">${t("analysis.input.hint")}</p>
    </form>`;
}

function handTemplate(
    hand: readonly TileFace[],
    sorted: boolean,
    actions: HandAnalysisActions,
): TemplateResult {
    const holdsDrawnTile = hand.length % 3 === 2;
    const drawnApart = holdsDrawnTile && !sorted;
    const shown = sorted ? sortedFaces(hand) : hand;
    function handTile(face: TileFace, index: number): TemplateResult {
        const tile = holdsDrawnTile
            ? tileButton(face, () => {
                  actions.discard(hand, face);
              })
            : FlatTile(face);
        return drawnApart && index === hand.length - 1
            ? html`<span class="analysis-hand-drawn">${tile}</span>`
            : tile;
    }
    return html`<div class="analysis-hand">${shown.map(handTile)}</div>`;
}

function optionsTemplate(
    options: HandAnalysisState["options"],
    actions: HandAnalysisActions,
): TemplateResult {
    return html`<div class="analysis-options">
        ${OPTION_LABELS.map(
            ([option, label]) =>
                html`<button
                    type="button"
                    class="games-switch"
                    role="switch"
                    name=${option}
                    aria-checked=${options[option] ? "true" : "false"}
                    @click=${() => {
                        actions.toggleOption(option);
                    }}
                >
                    <span class="games-switch-track" aria-hidden="true"></span>${t(label)}
                </button>`,
        )}
    </div>`;
}

function improvingTemplate(
    improving: readonly ImprovingTile[],
    aligned: readonly TileFace[] | null,
    draw: (tile: TileFace) => void,
): TemplateResult {
    function drawable({ left, tile }: ImprovingTile): TemplateResult {
        return html`<li>
            ${tileButton(
                tile,
                () => {
                    draw(tile);
                },
                t("analysis.tiles_left", { count: left }),
            )}
        </li>`;
    }
    function slot(face: TileFace): TemplateResult {
        const entry = improving.find(({ tile }) => tile === face);
        return entry === undefined
            ? html`<li class="analysis-tile-absent" aria-hidden="true">${FlatTile(face)}</li>`
            : drawable(entry);
    }
    return html`<ul class="analysis-improving">
        ${aligned === null ? improving.map(drawable) : aligned.map(slot)}
    </ul>`;
}

function secondStepText(secondStep: number, tiles: number, shanten: number): string {
    return shanten === AVERAGED_SHANTEN
        ? formatNumber(secondStep / tiles, { maximumFractionDigits: 1, minimumFractionDigits: 1 })
        : formatNumber(secondStep, { useGrouping: false });
}

function figuresTemplate(
    { kinds, secondStep, tiles }: Acceptance,
    shanten: number,
): TemplateResult {
    return html`<span class="analysis-kinds">${kinds}</span>
        <span class="analysis-ukeire">${tiles}</span>
        <span class="analysis-ukeire2"
            >${secondStep === null ? nothing : secondStepText(secondStep, tiles, shanten)}</span
        >`;
}

function figuresHeader({ secondStep }: Acceptance): TemplateResult {
    return html`<div class="analysis-header">
        <span></span>
        <span>${t("analysis.kinds")}</span>
        <span class="analysis-header-hint" title=${t("analysis.ukeire_hint")}
            >${t("analysis.ukeire")}</span
        >
        ${
            secondStep === null
                ? nothing
                : html`<span class="analysis-header-hint" title=${t("analysis.ukeire2_hint")}
                      >${t("analysis.ukeire2")}</span
                  >`
        }
    </div>`;
}

function discardRow(
    row: DiscardEfficiency,
    aligned: readonly TileFace[] | null,
    { actions, hand, yourDiscard }: RowsView,
): TemplateResult {
    const yours = isYourDiscard(row.discard, yourDiscard);
    const discard = (yours ? hand.find((face) => face === yourDiscard) : null) ?? row.discard;
    return html`<li class="analysis-row">
        <span class="analysis-discard"
            >${tileButton(discard, () => {
                actions.discard(hand, discard);
            })}</span
        >
        ${figuresTemplate(row, row.shanten)}
        ${improvingTemplate(row.improving, aligned, (tile) => {
            actions.show(drawNotation(hand, discard, tile));
        })}
        ${yours ? html`<span class="analysis-yours">${t("analysis.your_discard")}</span>` : nothing}
    </li>`;
}

function rowsTemplate(rows: readonly DiscardEfficiency[], view: RowsView): TemplateResult {
    const [first] = rows;
    const improving = rows.flatMap((row) => row.improving.map(({ tile }) => tile));
    const aligned = view.aligns ? sortedFaces([...new Set(improving)]) : null;
    return html`${first === undefined ? nothing : figuresHeader(first)}
        <ol class="analysis-rows">
            ${rows.map((row) => discardRow(row, aligned, view))}
        </ol>`;
}

function groupHeading({ shanten }: DiscardEfficiency, count: number): TemplateResult {
    return html`<h2>${shantenText(shanten)}</h2>
        <span class="lobby-table-count">${t("analysis.discard_count", { count })}</span>`;
}

function bestTemplate(
    rows: readonly DiscardEfficiency[],
    view: RowsView,
): TemplateResult | typeof nothing {
    const [first] = rows;
    return first === undefined
        ? nothing
        : html`<section class="analysis-group">
              <div class="lobby-section-header">${groupHeading(first, rows.length)}</div>
              ${rowsTemplate(rows, view)}
          </section>`;
}

function worseTemplate(
    rows: readonly DiscardEfficiency[],
    view: RowsView,
    shown: boolean,
): TemplateResult | typeof nothing {
    const [first] = rows;
    if (first === undefined) {
        return nothing;
    }
    function toggle({ currentTarget }: Event): void {
        if (currentTarget instanceof HTMLDetailsElement && currentTarget.open !== shown) {
            view.actions.showWorse(currentTarget.open);
        }
    }
    return html`<details class="analysis-group analysis-worse" ?open=${shown} @toggle=${toggle}>
        <summary class="lobby-section-header">${groupHeading(first, rows.length)}</summary>
        ${shown ? rowsTemplate(rows, view) : nothing}
    </details>`;
}

function efficiencyTemplate(
    analysis: HandAnalysis,
    yourDiscard: string | null,
    { options, worseShown }: HandAnalysisState,
    actions: HandAnalysisActions,
): TemplateResult {
    const { hand } = analysis;
    const efficiency = shownEfficiency(analysis, options);
    if (efficiency.kind === "draws") {
        return html`<section class="analysis-group">
            <div class="lobby-section-header"><h2>${shantenText(efficiency.shanten)}</h2></div>
            ${figuresHeader(efficiency)}
            <div class="analysis-row">
                <span></span>
                ${figuresTemplate(efficiency, efficiency.shanten)}
                ${improvingTemplate(efficiency.improving, null, (tile) => {
                    actions.show(drawNotation(hand, null, tile));
                })}
            </div>
        </section>`;
    }
    const { best, worse } = shantenGroups(efficiency.discards);
    const view: RowsView = { actions, aligns: options.alignment, hand, yourDiscard };
    return html`${
        efficiency.shanten < 0
            ? html`<p class="analysis-complete">${shantenText(efficiency.shanten)}</p>`
            : nothing
    }${bestTemplate(best, view)}${worseTemplate(worse, view, worseShown)}`;
}

function outcomeTemplate(state: HandAnalysisState, actions: HandAnalysisActions): TemplateResult {
    const { options, outcome } = state;
    switch (outcome.kind) {
        case "loading": {
            return listLoadingTemplate("rows", LOADING_ROWS);
        }
        case "failed": {
            return html`<div class="lobby-alert" role="alert">
                <p>${analysisErrorText(outcome.error)}</p>
            </div>`;
        }
        case "shown": {
            const { analysis, yourDiscard } = outcome;
            return html`${handTemplate(analysis.hand, options.sorted, actions)}
            ${optionsTemplate(options, actions)}
            ${efficiencyTemplate(analysis, yourDiscard, state, actions)}`;
        }
    }
}

export function renderHandAnalysis(
    host: HTMLElement,
    state: HandAnalysisState,
    actions: HandAnalysisActions,
): void {
    const title = t(TITLES[state.address.mode.gameType]);
    document.title = t("page.title.with_page", { page: title });
    render(
        html`<div class="analysis-page">
            <h1>${title}</h1>
            ${formTemplate(state, actions)} ${outcomeTemplate(state, actions)}
        </div>`,
        host,
    );
}
