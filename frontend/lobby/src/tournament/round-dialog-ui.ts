import { type TemplateResult, html, nothing, render } from "lit-html";
import { live } from "lit-html/directives/live.js";
import { repeat } from "lit-html/directives/repeat.js";

import { finalScoreText } from "@/history/final-score";
import { type MessageKey, formatList, formatNumber, t } from "@/i18n";
import { listLoadingTemplate, loadFailedTemplate } from "@/list-loading";
import { segmentsTemplate } from "@/mode-switch";
import { describeRoundRefusal, describeUnstartedReason } from "@/tournament/errors";
import {
    type LadderRow,
    type RoundDraft,
    type RoundFailure,
    type RoundPlan,
    type RoundProblem,
    SEATINGS,
    type Seating,
    isPicked,
    planRound,
    tablesOf,
} from "@/tournament/round";
import { type TournamentState, isLive } from "@/tournament/state";

export interface RoundActions {
    readonly cancel: () => void;
    readonly chooseSeating: (seating: Seating) => void;
    readonly editPositions: (positions: string) => void;
    readonly pick: (name: string, picked: boolean) => void;
    readonly retry: () => void;
    readonly start: () => void;
}

export interface RoundView {
    readonly actions: RoundActions;
    readonly owner: string;
    readonly state: TournamentState;
}

const TITLE_ID = "tournament-round-title";
const HINT_ID = "tournament-round-hint";
const LOADING_ROWS = 6;

const SEATING_LABELS: Record<Seating, MessageKey> = {
    manual: "tournament.round.manual",
    random: "tournament.round.random",
    swiss: "tournament.round.swiss",
};

const SEATING_HINTS: Record<Seating, MessageKey> = {
    manual: "tournament.round.manual_hint",
    random: "tournament.round.random_hint",
    swiss: "tournament.round.swiss_hint",
};

function describeProblem(problem: RoundProblem): string {
    switch (problem.kind) {
        case "format": {
            return t("tournament.round.problem.format", { line: problem.line });
        }
        case "incomplete": {
            return t("tournament.round.problem.incomplete", { count: problem.count });
        }
        case "offline": {
            return t("tournament.round.problem.offline", { players: formatList(problem.players) });
        }
        case "repeated": {
            return t("tournament.round.problem.repeated", { player: problem.player });
        }
        case "too_many": {
            return t("tournament.round.problem.too_many", { count: problem.count });
        }
        case "unknown": {
            return t("tournament.round.problem.unknown", { position: problem.position });
        }
    }
}

function describeFailure(failure: RoundFailure): string {
    if (failure.kind === "refused") {
        return describeRoundRefusal(failure.code, failure.players);
    }
    const tables = failure.tables.map(({ players }) => formatList(players)).join(" / ");
    return `${t("tournament.round.unstarted", { tables })} ${describeUnstartedReason(failure.tables[0]?.code)}`;
}

function scoreTemplate({ finalScore }: LadderRow): TemplateResult {
    return html`<span class="round-player-score">${finalScore === null ? nothing : finalScoreText(finalScore)}</span>`;
}

function pickRowTemplate({ actions, owner, state }: RoundView, row: LadderRow): TemplateResult {
    function toggle(event: Event): void {
        if (event.currentTarget instanceof HTMLInputElement) {
            actions.pick(row.name, event.currentTarget.checked);
        }
    }
    return html`<li>
        <label class="round-player">
            <input type="checkbox" name="player" value=${row.name} .checked=${live(isPicked(state.round, row, owner))} ?disabled=${state.round.starting} @change=${toggle} />
            <span class="round-player-name">${row.name}</span>
            ${scoreTemplate(row)}
        </label>
    </li>`;
}

function positionRowTemplate(row: LadderRow, online: boolean): TemplateResult {
    return html`<li class="round-player ${online ? "" : "round-player--offline"}">
        <span class="round-player-position">${formatNumber(row.position)}</span>
        <span class="round-player-name">${row.name}</span>
        ${online ? nothing : html`<span class="round-player-offline">${t("tournament.round.offline")}</span>`}
        ${scoreTemplate(row)}
    </li>`;
}

function ladderTemplate(view: RoundView): TemplateResult | typeof nothing {
    const { actions, state } = view;
    const { ladder, ladderFailed, seating } = state.round;
    if (ladder === null) {
        return ladderFailed
            ? loadFailedTemplate("tournament.results.load_failed", actions.retry)
            : listLoadingTemplate("compact-rows", LOADING_ROWS);
    }
    const online = new Set(state.players);
    const isManual = seating === "manual";
    const rows = isManual ? ladder : ladder.filter((row) => online.has(row.name));
    return html`<ul class="round-players" aria-label=${t("tournament.round.players")}>
        ${repeat(
            rows,
            (row) => `${seating === "manual" ? "position" : "pick"}-${row.position}`,
            (row) =>
                isManual
                    ? positionRowTemplate(row, online.has(row.name))
                    : pickRowTemplate(view, row),
        )}
    </ul>`;
}

function positionsTemplate({ actions, state }: RoundView, plan: RoundPlan): TemplateResult {
    function edit(event: Event): void {
        if (event.currentTarget instanceof HTMLTextAreaElement) {
            actions.editPositions(event.currentTarget.value);
        }
    }
    return html`
        <textarea name="positions" rows="3" autocomplete="off" spellcheck="false"
                  aria-label=${t("tournament.round.manual")} aria-describedby=${HINT_ID}
                  placeholder="1-4-8-12"
                  .value=${live(state.round.positions)} ?disabled=${state.round.starting}
                  @input=${edit}></textarea>
        ${
            plan.players.length === 0
                ? nothing
                : html`<ol class="round-tables">
                      ${tablesOf(plan.players).map((table) => html`<li>${formatList(table)}</li>`)}
                  </ol>`
        }
    `;
}

function statusTemplate(draft: RoundDraft, plan: RoundPlan): TemplateResult {
    const isBlank = draft.seating === "manual" && draft.positions.trim() === "";
    if (draft.failure !== null) {
        return html`<p class="round-failure" role="alert">${describeFailure(draft.failure)}</p>`;
    }
    const problem = draft.starting || draft.ladder === null || isBlank ? null : plan.problem;
    return html`<p class="round-status" role="status">${problem === null ? nothing : describeProblem(problem)}</p>`;
}

function dialogTemplate(view: RoundView): TemplateResult {
    const { actions, owner, state } = view;
    const { round } = state;
    const plan = planRound(round, state.players, owner);
    const canStart =
        round.ladder !== null &&
        plan.problem === null &&
        plan.tableCount > 0 &&
        !round.starting &&
        isLive(state);
    function submit(event: SubmitEvent): void {
        event.preventDefault();
        actions.start();
    }
    const seatings = SEATINGS.map((seating) => ({
        label: t(SEATING_LABELS[seating]),
        press: () => actions.chooseSeating(seating),
        pressed: seating === round.seating,
    }));
    return html`<form class="lobby-dialog__panel tournament-round" @submit=${submit}>
        <h2 id=${TITLE_ID}>${t("tournament.owner.start_games")}</h2>
        ${segmentsTemplate(seatings, t("tournament.round.seating"))}
        <div class="round-body">
            <p class="round-hint" id=${HINT_ID}>${t(SEATING_HINTS[round.seating])}</p>
            ${round.seating === "manual" ? positionsTemplate(view, plan) : nothing}
            ${ladderTemplate(view)}
        </div>
        ${statusTemplate(round, plan)}
        <div class="lobby-question__answers">
            <button type="button" class="secondary" @click=${actions.cancel}>${t("common.cancel")}</button>
            <button type="submit" ?disabled=${!canStart}>${
                plan.problem === null && plan.tableCount > 0
                    ? t("tournament.round.start", { count: plan.tableCount })
                    : t("tournament.owner.start_games")
            }</button>
        </div>
    </form>`;
}

export function drawRoundDialog(dialog: HTMLDialogElement, view: RoundView): void {
    dialog.setAttribute("aria-labelledby", TITLE_ID);
    render(dialogTemplate(view), dialog);
}
