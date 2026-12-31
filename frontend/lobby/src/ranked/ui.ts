import { type TemplateResult, html, nothing, render } from "lit-html";

import { GAME_LENGTH_NAMES } from "@/game-modes";
import { guestWarningTemplate } from "@/guest-warning-ui";
import { t, tParts } from "@/i18n";
import { describeRankedError } from "@/ranked/errors";
import { type RankedActions } from "@/ranked/handlers";
import {
    GUEST_ACCOUNT,
    PAGE_ERROR,
    type RankedQueue,
    type RankedState,
    canStartWithBots,
    isStarting,
    isWaitLost,
    offersWaitingAgain,
    secondsUntilBots,
} from "@/ranked/state";
import { gameLoaderTemplate } from "@/session";

const SECONDS_PER_MINUTE = 60;

function clockText(seconds: number): string {
    const rest = String(seconds % SECONDS_PER_MINUTE).padStart(2, "0");
    return `${String(Math.floor(seconds / SECONDS_PER_MINUTE))}:${rest}`;
}

function guestTemplate(): TemplateResult {
    return html`${guestWarningTemplate({
        hint: (register) => tParts("ranked.guest_hint", { register }),
        registerLabel: t("stats.guest_register_link"),
        title: t("ranked.guest_title"),
    })}
        <div class="ranked-wait-actions">
            <a href="/" class="lobby-link-btn secondary">${t("common.back_to_lobby")}</a>
        </div>`;
}

function endedTemplate(state: RankedState, actions: RankedActions): TemplateResult {
    if (state.pageError?.code === GUEST_ACCOUNT) {
        return guestTemplate();
    }
    const text =
        state.pageError === null
            ? t("ranked.wait.connection_lost")
            : describeRankedError(state.pageError.code);
    const seatedRoomId = state.pageError?.seatedRoomId ?? null;
    return html`<div class="lobby-alert ${state.pageError === null ? "warning" : ""}" role="alert">
            <p>${text}</p>
        </div>
        <div class="ranked-wait-actions">
            <a href="/" class="lobby-link-btn secondary">${t("common.back_to_lobby")}</a>
            ${
                offersWaitingAgain(state)
                    ? html`<button type="button" @click=${actions.waitAgain}>${t("ranked.wait.again")}</button>`
                    : nothing
            }
            ${
                state.pageError?.code === PAGE_ERROR.GAME_START_INVALID
                    ? html`<a href=${window.location.pathname} class="lobby-link-btn">${t("common.reload")}</a>`
                    : nothing
            }
            ${
                seatedRoomId === null
                    ? nothing
                    : html`<a href="/rooms/${encodeURIComponent(seatedRoomId)}" class="lobby-link-btn">${t("common.go_to_table")}</a>`
            }
        </div>`;
}

function statusTemplate(state: RankedState, now: number): TemplateResult {
    if (isStarting(state, now)) {
        return html`<p class="ranked-wait-status clockless" role="status">${t("ranked.wait.starting")}</p>`;
    }
    const { queue } = state;
    if (queue === null) {
        return html`<p class="ranked-wait-status clockless late" role="status">${t("room.hint.connecting")}</p>`;
    }
    if (!queue.botsAvailable) {
        return html`<p class="ranked-wait-status clockless" role="status">${t("ranked.wait.needs_full_table")}</p>`;
    }
    const time = html`<strong class="ranked-wait-clock">${clockText(secondsUntilBots(queue, now))}</strong>`;
    return html`<p class="ranked-wait-status">${tParts("ranked.wait.countdown", { time })}</p>`;
}

const PERSON_MARK = html`<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
    <circle cx="8" cy="5" r="3"></circle>
    <path d="M2.5 14a5.5 5.5 0 0 1 11 0z"></path>
</svg>`;

function openSeatTemplate(queue: RankedQueue | null): TemplateResult {
    return html`<li class="room-player-item open">
        <span class="room-seat-mark open"></span>
        <span class="room-player-name">${queue === null ? nothing : t("room.seat.open")}</span>
    </li>`;
}

function takenSeatTemplate(isViewer: boolean): TemplateResult {
    return html`<li class="room-player-item ${isViewer ? "me" : ""}">
        <span class="room-seat-mark person">${PERSON_MARK}</span>
        <span class="room-player-name">${t(isViewer ? "ranked.wait.you" : "ranked.wait.player")}</span>
    </li>`;
}

function seatsTemplate(queue: RankedQueue | null, seats: number): TemplateResult {
    const waiting = queue?.waiting ?? 0;
    return html`<div class="room-panel room-players-panel"><ul class="room-player-list" aria-busy=${queue === null ? "true" : "false"}>
        ${Array.from({ length: seats }, (_seat, index) =>
            index < waiting ? takenSeatTemplate(index === 0) : openSeatTemplate(queue),
        )}
    </ul></div>`;
}

function waitTemplate(
    state: RankedState,
    seats: number,
    actions: RankedActions,
    now: number,
): TemplateResult {
    return html`${statusTemplate(state, now)}
        ${seatsTemplate(state.queue, seats)}
        <p class="ranked-wait-note">${t("ranked.wait.full_table_starts")}</p>
        <div class="ranked-wait-answers">
            <button type="button" class="secondary" ?disabled=${isStarting(state, now)} @click=${actions.cancel}>${t("common.cancel")}</button>
            <button type="button" ?disabled=${!canStartWithBots(state, now)} @click=${actions.startWithBots}>
                ${t("ranked.wait.start_with_bots")}
            </button>
        </div>`;
}

export function rankedPageTemplate(
    state: RankedState,
    actions: RankedActions,
    now: number,
): TemplateResult {
    const { gameType, handedOff } = state;
    return html`<section class="ranked-wait ${handedOff ? "covered-by-loader" : ""}" ?inert=${handedOff}>
        <div class="lobby-section-header">
            <h2>${t("ranked.title")}</h2>
            ${
                gameType === null
                    ? nothing
                    : html`<small class="lobby-mode-alias"
                          >${t(gameType.mode.playersKey)} · ${t(GAME_LENGTH_NAMES[gameType.length])}</small
                      >`
            }
        </div>
        ${
            gameType === null || state.pageError !== null || isWaitLost(state)
                ? endedTemplate(state, actions)
                : waitTemplate(state, gameType.mode.seatCount, actions, now)
        }
    </section>
    ${handedOff ? gameLoaderTemplate(state.gameReopen?.offered === true ? actions.reopenGame : null) : nothing}`;
}

export function renderRankedPage(
    host: HTMLElement,
    state: RankedState,
    actions: RankedActions,
): void {
    document.title = t("page.title.with_page", { page: t("ranked.title") });
    render(rankedPageTemplate(state, actions, Date.now()), host);
}
