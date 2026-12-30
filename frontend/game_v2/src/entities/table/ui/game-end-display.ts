import { type TemplateResult, html, nothing } from "lit-html";

import { type GameEndDisplayState, type GameEndSeat } from "@/entities/table/lib/game-end-display";
import { type GameEndRankDisplay } from "@/entities/table/lib/game-end-rank";
import { t } from "@/shared/i18n";

import { GameEndAchievements, type GameEndUnlocks } from "./game-end-achievements";
import { GameEndRank } from "./game-end-rank";
import { type PanelAction, PanelActions } from "./panel-actions";
import { PlayerName } from "./player-name";

const MOST_UNLOCK_ROWS = 4;
const MOST_UNLOCK_ROWS_BELOW_RANK = 3;
const MOST_UNLOCK_ROWS_BELOW_NEW_STAKES = 2;

function mostUnlockRows(rank: GameEndRankDisplay | null): number {
    if (rank === null) {
        return MOST_UNLOCK_ROWS;
    }
    return rank.newStakes === null
        ? MOST_UNLOCK_ROWS_BELOW_RANK
        : MOST_UNLOCK_ROWS_BELOW_NEW_STAKES;
}

function SeatRow(seat: GameEndSeat, accentTurn: number): TemplateResult {
    const classes = seat.isViewer ? "seating__seat seating__seat--viewer" : "seating__seat";
    return html`<li class=${classes}>
        <span class="seating__placement" style="--accent-turn: ${accentTurn}">${seat.placement}</span>
        ${PlayerName(seat.name, "seating__name")}
        <span class="seating__marks">
            ${seat.isAiPlayer ? html`<span class="seating__mark">${t("game.seat.ai_tag")}</span>` : nothing}
            ${seat.isViewer ? html`<span class="seating__mark seating__mark--viewer">${t("game.seat.you")}</span>` : nothing}
        </span>
        <span class="seating__score">${seat.score}</span>
        <span class="seating__result seating__result--${seat.resultTone}">${seat.result}</span>
    </li>`;
}

export interface GameEndGains {
    readonly rank: GameEndRankDisplay | null;
    readonly unlocks: GameEndUnlocks;
}

function Gains({ rank, unlocks }: GameEndGains): TemplateResult | typeof nothing {
    if (rank === null && unlocks.unlocked.length === 0) {
        return nothing;
    }
    return html`<div class="seating__gains">
        ${rank === null ? nothing : GameEndRank(rank)}
        ${GameEndAchievements(unlocks, mostUnlockRows(rank))}
    </div>`;
}

/**
 * The game's end on the seating panel: the game's length, the seats in placement order with their places, final points
 * and results, what the player gained (their rank after a ranked game, what they unlocked), and its ways on.
 */
export function GameEndDisplay(
    display: GameEndDisplayState,
    actions: readonly PanelAction[],
    gains?: GameEndGains,
): TemplateResult {
    const title =
        display.gameType === null
            ? t("game.summary.title")
            : t("game.summary.title_with_type", { type: display.gameType });
    return html`<section class="seating seating--end" aria-label=${t("game.summary.title")}>
        <h2 class="seating__title">${title}</h2>
        <ol class="seating__seats">
            <li class="seating__seat seating__seat--head" aria-hidden="true">
                <span></span><span></span><span></span>
                <span class="seating__score">${t("game.summary.score")}</span>
                <span class="seating__result">${t("game.summary.result")}</span>
            </li>
            ${display.seats.map((seat, index) => SeatRow(seat, display.seats.length - 1 - index))}
        </ol>
        ${gains === undefined ? nothing : Gains(gains)}
        ${PanelActions(actions)}
    </section>`;
}
