import { type TemplateResult, html, nothing, render } from "lit-html";
import { live } from "lit-html/directives/live.js";
import { repeat } from "lit-html/directives/repeat.js";

import { finalScoreText } from "@/history/final-score";
import { type MessageKey, formatList, formatNumber, t } from "@/i18n";
import { listLoadingTemplate, loadFailedTemplate } from "@/list-loading";
import { segmentsTemplate } from "@/mode-switch";
import { describeRoundRefusal, describeUnstartedReason } from "@/tournament/errors";
import {
    BOT_SEAT,
    type LadderRow,
    ROUND_BOTS,
    type RoundBots,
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
    readonly chooseBots: (bots: RoundBots) => void;
    readonly chooseSeating: (seating: Seating) => void;
    readonly editPositions: (positions: string) => void;
    readonly pick: (name: string, picked: boolean) => void;
    readonly retry: () => void;
    readonly start: () => void;
}

export interface RoundView {
    readonly actions: RoundActions;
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

function describeBots(bots: RoundBots): string {
    switch (bots) {
        case null: {
            return t("tournament.round.no_bots");
        }
        case "easy": {
            return t("lobby.action.easy_bots");
        }
        case "medium": {
            return t("lobby.action.medium_bots");
        }
    }
}

function describeBotSeat(bots: RoundBots, replaced: string): string {
    if (replaced === BOT_SEAT) {
        return t(bots === "medium" ? "room.seat.medium_bot" : "room.seat.easy_bot");
    }
    return t(
        bots === "medium" ? "tournament.round.medium_bot_for" : "tournament.round.easy_bot_for",
        { player: replaced },
    );
}

function formatTable(
    players: readonly string[],
    bots: RoundBots,
    replaced: readonly string[] = [],
): string {
    return formatList(
        players.map((name, seat) =>
            name === BOT_SEAT ? describeBotSeat(bots, replaced[seat] ?? BOT_SEAT) : name,
        ),
    );
}

function describeSeatingHint({ bots, seating }: RoundDraft): string {
    return seating === "manual" && bots !== null
        ? t("tournament.round.manual_bots_hint")
        : t(SEATING_HINTS[seating]);
}

function describeProblem(problem: RoundProblem, bots: RoundBots): string {
    switch (problem.kind) {
        case "format": {
            return bots === null
                ? t("tournament.round.problem.format", { line: problem.line })
                : t("tournament.round.problem.format_bots", { line: problem.line });
        }
        case "no_player": {
            return t("tournament.round.problem.no_player", { line: problem.line });
        }
        case "incomplete": {
            if (bots !== null || problem.count === 0) {
                return t("tournament.round.problem.no_selection");
            }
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

function describeFailure(failure: RoundFailure, bots: RoundBots): string {
    if (failure.kind === "refused") {
        return describeRoundRefusal(failure.code, failure.players);
    }
    const tables = failure.tables.map(({ players }) => formatTable(players, bots)).join(" / ");
    return `${t("tournament.round.unstarted", { tables })} ${describeUnstartedReason(failure.tables[0]?.code)}`;
}

function scoreTemplate({ finalScore }: LadderRow): TemplateResult {
    return html`<span class="round-player-score">${finalScore === null ? nothing : finalScoreText(finalScore)}</span>`;
}

function describeAbsence(state: TournamentState, name: string): string | null {
    if (state.players.includes(name)) {
        return null;
    }
    return state.games.some((game) => game.players.includes(name))
        ? t("tournament.round.playing")
        : t("tournament.round.offline");
}

function absenceTemplate(absence: string | null): TemplateResult | typeof nothing {
    return absence === null ? nothing : html`<span class="round-player-away">${absence}</span>`;
}

function pickRowTemplate({ actions, state }: RoundView, row: LadderRow): TemplateResult {
    const absence = describeAbsence(state, row.name);
    const isAway = absence !== null;
    function toggle(event: Event): void {
        if (event.currentTarget instanceof HTMLInputElement) {
            actions.pick(row.name, event.currentTarget.checked);
        }
    }
    return html`<li>
        <label class="round-player ${isAway ? "round-player--away" : ""}">
            <input type="checkbox" name="player" value=${row.name} .checked=${live(!isAway && isPicked(state.round, row))} ?disabled=${isAway || state.round.starting !== null} @change=${toggle} />
            <span class="round-player-name">${row.name}</span>
            ${absenceTemplate(absence)}
            ${scoreTemplate(row)}
        </label>
    </li>`;
}

function positionRowTemplate({ state }: RoundView, row: LadderRow): TemplateResult {
    const absence = describeAbsence(state, row.name);
    return html`<li class="round-player ${absence === null ? "" : "round-player--away"}">
        <span class="round-player-position">${formatNumber(row.position)}</span>
        <span class="round-player-name">${row.name}</span>
        ${absenceTemplate(absence)}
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
    const isManual = seating === "manual";
    return html`<ul class="round-players" aria-label=${t("tournament.round.players")}>
        ${repeat(
            ladder,
            (row) => `${isManual ? "position" : "pick"}-${row.position}`,
            (row) => (isManual ? positionRowTemplate(view, row) : pickRowTemplate(view, row)),
        )}
    </ul>`;
}

function positionsTemplate({ actions, state }: RoundView, plan: RoundPlan): TemplateResult {
    function edit(event: Event): void {
        if (event.currentTarget instanceof HTMLTextAreaElement) {
            actions.editPositions(event.currentTarget.value);
        }
    }
    const replaced = tablesOf(plan.replaced);
    return html`
        <textarea name="positions" rows="3" autocomplete="off" spellcheck="false"
                  aria-label=${t("tournament.round.manual")} aria-describedby=${HINT_ID}
                  placeholder="1-4-8-12"
                  .value=${live(state.round.positions)} ?disabled=${state.round.starting !== null}
                  @input=${edit}></textarea>
        ${
            plan.players.length === 0
                ? nothing
                : html`<ol class="round-tables">
                      ${tablesOf(plan.players).map((table, index) => html`<li>${formatTable(table, state.round.bots, replaced[index])}</li>`)}
                  </ol>`
        }
    `;
}

function describePlan({ botCount, problem }: RoundPlan, bots: RoundBots): string {
    if (problem !== null) {
        return describeProblem(problem, bots);
    }
    return botCount === 0 ? "" : t("tournament.round.bot_seats", { count: botCount });
}

function statusTemplate(draft: RoundDraft, plan: RoundPlan): TemplateResult {
    const isBlank = draft.seating === "manual" && draft.positions.trim() === "";
    if (draft.failure !== null) {
        return html`<p class="round-failure" role="alert">${describeFailure(draft.failure, draft.bots)}</p>`;
    }
    const isPlanned = draft.ladder !== null && !isBlank;
    return html`<p class="round-status" role="status">${isPlanned ? describePlan(plan, draft.bots) : nothing}</p>`;
}

function dialogTemplate(view: RoundView): TemplateResult {
    const { actions, state } = view;
    const { round } = state;
    const plan = round.starting ?? planRound(round, state.players);
    const isStarting = round.starting !== null;
    const canStart =
        round.ladder !== null &&
        plan.problem === null &&
        plan.tableCount > 0 &&
        !isStarting &&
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
    const botChoices = ROUND_BOTS.map((bots) => ({
        label: describeBots(bots),
        press: () => actions.chooseBots(bots),
        pressed: bots === round.bots,
    }));
    return html`<form class="lobby-dialog__panel tournament-round" @submit=${submit}>
        <h2 id=${TITLE_ID}>${t("tournament.owner.start_games")}</h2>
        ${segmentsTemplate(seatings, t("tournament.round.seating"), isStarting)}
        <div class="round-body">
            <p class="round-hint" id=${HINT_ID}>${describeSeatingHint(round)}</p>
            ${round.seating === "manual" ? positionsTemplate(view, plan) : nothing}
            ${ladderTemplate(view)}
        </div>
        <div class="round-bots">
            <span aria-hidden="true">${t("tournament.round.bots")}</span>
            ${segmentsTemplate(botChoices, t("tournament.round.bots"), isStarting)}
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
