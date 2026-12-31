import { type TemplateResult, html, nothing } from "lit-html";

import { type DecisionCountdown } from "@/entities/client/model/countdown";
import {
    countdownAnnouncement,
    expiryNote,
    moveName,
} from "@/entities/client/model/countdown-text";
import { type OpeningControls, type PlayDisplay } from "@/entities/client/model/play-display";
import { type PlayCommand } from "@/entities/client/model/play-ui";
import { formatNumber, t } from "@/shared/i18n";
import { assertNever } from "@/shared/lib";

import { withSecondsFigure } from "./seconds-figure";
import { FailurePanel, LeaveConfirm } from "./session-panels";

/** What the rotate panel shows, all of it the live board's display: the status, what is owed, the way back, an end. */
export type RotatePanelView = Pick<
    PlayDisplay,
    | "failure"
    | "gameRuns"
    | "leave"
    | "offersLandscape"
    | "opening"
    | "owedCountdown"
    | "status"
    | "testPlay"
>;

function owedMoveName(move: DecisionCountdown["move"]): string {
    return move === "result" ? t("game.rotate.result") : moveName(move);
}

function runningClock(countdown: Extract<DecisionCountdown, { kind: "running" }>): TemplateResult {
    const { clock, move, secondsLeft } = countdown;
    const left = t("game.rotate.seconds", { seconds: formatNumber(secondsLeft) });
    return html`<p class="rotate-panel__move">${owedMoveName(move)}</p>
        <p class="rotate-panel__countdown" aria-live="off">
            ${withSecondsFigure(left, secondsLeft, "rotate-panel__seconds")}
        </p>
        <p class="rotate-panel__caption">
            ${t(clock?.inBank === true ? "game.rotate.time_bank" : "game.rotate.time_left")}
        </p>`;
}

function owedMove(countdown: DecisionCountdown): TemplateResult {
    switch (countdown.kind) {
        case "running": {
            return html`<div class="rotate-panel__decision">${runningClock(countdown)}</div>`;
        }
        case "untimed": {
            return html`<div class="rotate-panel__decision">
                <p class="rotate-panel__move">${owedMoveName(countdown.move)}</p>
                <p class="rotate-panel__caption">${t("game.rotate.no_time_limit")}</p>
            </div>`;
        }
        case "expired": {
            return html`<div class="rotate-panel__decision rotate-panel__decision--expired">
                <p class="rotate-panel__time-up">${t("game.countdown.time_is_up")}</p>
                <p class="rotate-panel__consequence">${expiryNote(countdown.move)}</p>
            </div>`;
        }
        default: {
            return assertNever(countdown);
        }
    }
}

function rotateIcon(): TemplateResult {
    return html`<svg class="rotate-panel__icon" viewBox="0 0 64 64" aria-hidden="true">
        <rect x="22" y="8" width="20" height="36" rx="3" />
        <path d="M14 50 a20 20 0 0 0 36 0" />
        <path d="M42.8 53.5 L50 50 L51.7 57.8" />
    </svg>`;
}

function PlayInLandscape(onCommand: (command: PlayCommand) => void): TemplateResult {
    return html`<button
        type="button"
        class="rotate-panel__play"
        @click=${() => onCommand({ kind: "enter_fullscreen" })}
    >${t("game.rotate.play")}</button>`;
}

function StartConfirm(
    { action }: OpeningControls,
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    return html`<button
        type="button"
        class="rotate-panel__start"
        ?disabled=${action === null}
        @click=${() => {
            if (action !== null) {
                onCommand(action.command);
            }
        }}
    >${action?.label ?? t("game.result.waiting")}</button>`;
}

/**
 * The full-screen notice the live game shows instead of the table in a portrait viewport,
 * shows the session's status for a player, its way back (asking first mid-game, the button kept but hidden while
 * asking, so focus can return to it), and Tap to play where the browser can turn the page, except while asking. Where
 * it cannot, the game's start has its OK here, which stays in place, disabled, while the seat waits for the others. A
 * decision or a round result's confirm that awaits the viewer shows with its time left, or that time is up and what
 * the server does; with none awaited, a running game says that it goes on. An end that stopped the session on the page
 * shows why and the way on instead. Only the status line and the countdown's thresholds are live regions.
 */
export function RotatePanel(
    {
        failure,
        gameRuns,
        leave,
        offersLandscape,
        opening,
        owedCountdown: countdown,
        status,
        testPlay,
    }: RotatePanelView,
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    if (failure !== null) {
        return html`<div class="rotate-panel rotate-panel--ended">
            <span class="connection-status status-${status.tone}" role="status">${status.label}</span>
            ${FailurePanel(failure, onCommand)}
        </div>`;
    }
    const offersPlay = offersLandscape && !leave.confirming;
    const startsHere = countdown?.move === "start" || opening?.waiting === true;
    const start = offersLandscape || leave.confirming || !startsHere ? null : opening;
    const idleNote = gameRuns ? t("game.rotate.game_runs") : "";
    return html`<div class="rotate-panel">
        <div class="rotate-panel__body">
            ${rotateIcon()}
            <h2 class="rotate-panel__title">${t(offersLandscape ? "game.rotate.play_title" : "game.rotate.title")}</h2>
            <p class="rotate-panel__hint">${t(offersPlay ? "game.rotate.play_hint" : "game.rotate.hint")}</p>
            <span class="connection-status status-${status.tone}" role="status">${status.label}</span>
            <div class="rotate-panel__play-state">
                ${countdown === null ? idleNote : owedMove(countdown)}
            </div>
            <span class="rotate-panel__announce" aria-live="polite">${countdownAnnouncement(countdown)}</span>
        </div>
        <div class="rotate-panel__foot">
            ${offersPlay ? PlayInLandscape(onCommand) : ""}
            ${start === null ? "" : StartConfirm(start, onCommand)}
            ${leave.confirming ? LeaveConfirm(testPlay, onCommand) : ""}
            <button
                class="secondary rotate-panel__leave"
                ?hidden=${leave.confirming}
                aria-haspopup=${leave.command.kind === "ask_leave" ? "dialog" : nothing}
                @click=${() => onCommand(leave.command)}
            >
                ${t("common.back_to_lobby")}
            </button>
        </div>
    </div>`;
}

export function PageRotatePanel(leave: Readonly<{ href: string; label: string }>): TemplateResult {
    return html`<div class="page-rotate">
        <div class="rotate-panel">
            <div class="rotate-panel__body">
                ${rotateIcon()}
                <h2 class="rotate-panel__title">${t("game.rotate.title")}</h2>
                <p class="rotate-panel__hint">${t("game.rotate.hint")}</p>
            </div>
            <div class="rotate-panel__foot">
                <a class="rotate-panel__leave" href=${leave.href} role="button">${leave.label}</a>
            </div>
        </div>
    </div>`;
}
