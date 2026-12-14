import { type TemplateResult, html, nothing, render } from "lit-html";

import { chatComposerTemplate, chatLogTemplate, scrollChatToLatest } from "@/chat";
import { type MessageKey, t } from "@/i18n";
import { OCCUPANCY } from "@/occupancy-errors";
import { type ActionCallbacks, describeRoomError } from "@/room/handlers";
import {
    BOT_LEVELS,
    type ConnectionStatus,
    PAGE_ERROR,
    type PageError,
    type PlayerInfo,
    ROOM_SEATS,
    type RoomState,
    type SeatPick,
    TSUMOGIRI,
    canAct,
    canSendStart,
    countFreeBots,
    describeStartBlocker,
    findShortLevel,
    getMyReadyState,
    isConnectionLost,
    isMe,
    isSeated,
    offersBots,
} from "@/room/state";

const PICKED_LABEL: Readonly<Record<SeatPick, MessageKey>> = {
    hard: "room.seat.hard_bot",
    medium: "room.seat.medium_bot",
    tsumogiri: "room.seat.tsumogiri_bot",
};

const PICK_CHOICE: Readonly<Record<SeatPick, MessageKey>> = {
    hard: "room.seat.pick_hard",
    medium: "room.seat.pick_medium",
    tsumogiri: "room.seat.pick_tsumogiri",
};

const STATUS_LABEL: Readonly<Record<ConnectionStatus, MessageKey>> = {
    connected: "room.status.connected",
    connecting: "room.status.connecting",
    disconnected: "room.status.disconnected",
    error: "room.status.error",
};

interface RoomPage {
    actions: ActionCallbacks;
    chatMaxLength: number;
    container: HTMLElement;
    roomName: string;
    state: RoomState;
}

interface RecoveryLink {
    href: string;
    label: string;
}

function backToLobbyLink(): RecoveryLink {
    return { href: "/", label: t("common.back_to_lobby") };
}

function reloadLink(): RecoveryLink {
    return { href: window.location.pathname, label: t("common.reload") };
}

function recoveryLinks({ code, seatedRoomId }: PageError): RecoveryLink[] {
    if (code === OCCUPANCY.ALREADY_IN_ROOM && seatedRoomId) {
        return [
            { href: `/rooms/${encodeURIComponent(seatedRoomId)}`, label: t("common.go_to_table") },
            backToLobbyLink(),
        ];
    }
    switch (code) {
        case PAGE_ERROR.GAME_START_INVALID:
        case PAGE_ERROR.JOIN_RETRIES_EXHAUSTED:
        case PAGE_ERROR.PAGE_SETUP_FAILED: {
            return [reloadLink(), backToLobbyLink()];
        }
        default: {
            return [backToLobbyLink()];
        }
    }
}

function alertTemplate(
    tone: "error" | "warning",
    text: string,
    links: readonly RecoveryLink[],
): TemplateResult {
    return html`
        <div class="lobby-alert ${tone === "warning" ? "warning" : ""}" role="alert">
            <p>${text}</p>
            <p class="lobby-alert-actions">
                ${links.map((link) => html`<a href=${link.href}>${link.label}</a>`)}
            </p>
        </div>
    `;
}

function noticeTemplate(state: RoomState): TemplateResult | typeof nothing {
    if (state.pageError) {
        return alertTemplate(
            "error",
            describeRoomError(state.pageError.code),
            recoveryLinks(state.pageError),
        );
    }
    if (isConnectionLost(state)) {
        return alertTemplate("warning", t("room.connection_lost"), [
            reloadLink(),
            backToLobbyLink(),
        ]);
    }
    return nothing;
}

function seatStatus(player: PlayerInfo): { label: string; tone: string } {
    if (player.is_owner) {
        return { label: t("room.seat.host"), tone: "host" };
    }
    if (player.ready) {
        return { label: t("room.seat.ready"), tone: "ready" };
    }
    return { label: t("room.seat.not_ready"), tone: "not-ready" };
}

function nameInitial(name: string): string {
    return ([...name.trim()][0] ?? "").toLocaleUpperCase();
}

function seatMarkTemplate(player: PlayerInfo): TemplateResult {
    if (player.is_owner) {
        return html`<span class="room-seat-crest"></span>`;
    }
    return html`<span class="room-seat-seal">${nameInitial(player.name)}</span>`;
}

function botMarkTemplate(pick: SeatPick): TemplateResult {
    return html`<span class="room-bot-mark" data-pick=${pick} aria-hidden="true"></span>`;
}

function readyCheckTemplate(player: PlayerInfo): TemplateResult | typeof nothing {
    if (player.is_owner || !player.ready) {
        return nothing;
    }
    return html`
        <svg class="room-ready-check" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
            <path d="M2.5 7.5l3 3 6-7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
    `;
}

function seatBadge(player: PlayerInfo): TemplateResult | typeof nothing {
    if (player.is_owner) {
        return html`
            <span class="room-player-badge">${t("room.seat.host")}</span>
        `;
    }
    return nothing;
}

function playerRowTemplate(state: RoomState, player: PlayerInfo): TemplateResult {
    const status = seatStatus(player);
    const me = isMe(state, player);
    return html`
        <div class="room-player-item ${me ? "me" : ""}">
            <span class="room-player-status room-seat-tile ${status.tone}" role="img" title=${status.label} aria-label=${status.label}>
                ${seatMarkTemplate(player)}
            </span>
            <span class="room-player-name">${player.name}</span>
            ${
                me
                    ? html`
                          <span class="room-player-badge you">${t("room.badge.you")}</span>
                      `
                    : nothing
            }
            ${seatBadge(player)}
            ${readyCheckTemplate(player)}
        </div>
    `;
}

function plusTemplate(): TemplateResult {
    return html`
        <svg class="room-seat-plus" width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
            <path d="M5 1v8M1 5h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
    `;
}

function openSeatRowTemplate(controls: TemplateResult | typeof nothing): TemplateResult {
    const label = t("room.seat.open");
    return html`
        <div class="room-player-item open">
            <span class="room-player-status room-seat-tile open" role="img" title=${label} aria-label=${label}></span>
            ${controls === nothing ? nothing : plusTemplate()}
            <span class="room-player-name">${label}</span>
            ${controls}
        </div>
    `;
}

function freeBotsLabel(free: number): string {
    return free === 0 ? t("room.seat.none_free") : t("room.seat.free_count", { free });
}

interface SeatChoice {
    available: boolean;
    freeLabel: string | null;
    pick: SeatPick;
}

function seatChoices(state: RoomState): SeatChoice[] {
    return [
        { available: true, freeLabel: null, pick: TSUMOGIRI },
        ...BOT_LEVELS.map((level) => {
            const free = countFreeBots(state, level);
            return { available: free > 0, freeLabel: freeBotsLabel(free), pick: level };
        }),
    ];
}

function seatChoicesTemplate(
    state: RoomState,
    actions: ActionCallbacks,
    seat: number,
): TemplateResult {
    return html`
        <div class="room-seat-picks">
            ${seatChoices(state).map(
                ({ available, freeLabel, pick }) => html`
                    <button class="room-seat-btn room-seat-pick-btn"
                            data-pick=${pick}
                            ?disabled=${!canAct(state) || !available}
                            @click=${() => actions.handlePickSeat(seat, pick)}>
                        ${botMarkTemplate(pick)}
                        <span class="room-seat-pick-name">${t(PICK_CHOICE[pick])}</span>
                        ${
                            freeLabel === null
                                ? nothing
                                : html`<span class="room-seat-pick-free">${freeLabel}</span>`
                        }
                    </button>
                `,
            )}
        </div>
    `;
}

interface PickedSeat {
    pick: SeatPick;
    seat: number;
}

function pickedSeatRowTemplate(
    state: RoomState,
    actions: ActionCallbacks,
    { pick, seat }: PickedSeat,
): TemplateResult {
    const label = t(PICKED_LABEL[pick]);
    const remove = t("room.seat.remove_bot");
    return html`
        <div class="room-player-item picked-bot">
            <span class="room-player-status room-seat-tile bot" role="img" title=${label} aria-label=${label}>
                ${botMarkTemplate(pick)}
            </span>
            <span class="room-player-name">
                ${label}
                ${
                    pick === TSUMOGIRI
                        ? html`<small class="room-seat-hint">${t("room.seat.tsumogiri_bot_hint")}</small>`
                        : nothing
                }
            </span>
            <button class="room-seat-btn room-seat-remove-btn"
                    title=${remove}
                    aria-label=${remove}
                    ?disabled=${!canAct(state)}
                    @click=${() => actions.handleUnpickSeat(seat)}>
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                    <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
                </svg>
            </button>
        </div>
    `;
}

function pendingSeatsTemplate(): TemplateResult {
    return html`
        <div class="room-player-list room-table" aria-busy="true">
            ${Array.from(
                { length: ROOM_SEATS },
                (_seat, index) => html`
                    <div class="room-player-item open">
                        <span class="room-player-status room-seat-tile open"></span>
                        <span class="room-player-name">${index === 0 ? t("room.taking_seat") : nothing}</span>
                    </div>
                `,
            )}
        </div>
    `;
}

function playerListTemplate(state: RoomState, actions: ActionCallbacks): TemplateResult {
    if (state.players.length === 0) {
        return pendingSeatsTemplate();
    }
    const offered = offersBots(state);
    function rowTemplate(player: PlayerInfo, seat: number): TemplateResult {
        if (!player.is_bot) {
            return playerRowTemplate(state, player);
        }
        if (!offered) {
            return openSeatRowTemplate(nothing);
        }
        const pick = state.seatPicks.get(seat);
        return pick === undefined
            ? openSeatRowTemplate(seatChoicesTemplate(state, actions, seat))
            : pickedSeatRowTemplate(state, actions, { pick, seat });
    }
    return html`<div class="room-player-list room-table">${state.players.map(rowTemplate)}</div>`;
}

function actionHintTemplate(hint: string | null): TemplateResult | typeof nothing {
    if (hint === null) {
        return nothing;
    }
    return html`<p class="room-action-hint" id="room-action-hint">${hint}</p>`;
}

function actionTemplate(
    state: RoomState,
    actions: ActionCallbacks,
): TemplateResult | typeof nothing {
    if (!isSeated(state)) {
        return html`<button class="room-start-btn" disabled>${t("room.start")}</button>`;
    }
    const enabled = canAct(state);
    if (state.isOwner) {
        const blocker = enabled ? describeStartBlocker(state) : null;
        return html`
            <button class="room-start-btn"
                    ?disabled=${!enabled || !canSendStart(state) || findShortLevel(state) !== undefined}
                    aria-describedby=${blocker ? "room-action-hint" : nothing}
                    @click=${actions.handleStartGame}>
                ${t("room.start")}
            </button>
            ${actionHintTemplate(blocker)}
        `;
    }
    const ready = getMyReadyState(state);
    const hint = ready ? t("room.hint.ready") : t("room.hint.not_ready");
    return html`
        <button class="room-ready-btn ${ready ? "outline secondary" : ""}"
                ?disabled=${!enabled}
                aria-describedby=${enabled ? "room-action-hint" : nothing}
                @click=${actions.handleToggleReady}>
            ${ready ? t("room.cancel_ready") : t("room.ready")}
        </button>
        ${actionHintTemplate(enabled ? hint : null)}
    `;
}

function panelsTemplate(page: RoomPage): TemplateResult {
    const { actions, state } = page;
    return html`
        <div class="room-content">
            <section class="room-panel room-players-panel" aria-labelledby="room-players-title">
                <h3 class="room-panel-title" id="room-players-title">${t("room.players_title")}</h3>
                ${playerListTemplate(state, actions)}
                <div class="room-action">${actionTemplate(state, actions)}</div>
            </section>
            <section class="room-panel room-chat-panel" aria-labelledby="room-chat-title">
                <h3 class="room-panel-title" id="room-chat-title">${t("room.chat_title")}</h3>
                ${chatLogTemplate(state.chatMessages)}
                ${chatComposerTemplate({
                    chatMaxLength: page.chatMaxLength,
                    enabled: canAct(state),
                    send: actions.handleSendChat,
                })}
            </section>
        </div>
    `;
}

function connectionStatusTemplate(status: ConnectionStatus): TemplateResult {
    return html`
        <span class="connection-status status-${status}" role="status">
            <span class="connection-status-text">
                <span class="connection-status-label">${t(STATUS_LABEL[status])}</span>
                ${Object.values(STATUS_LABEL).map(
                    (key) =>
                        html`<span class="connection-status-sizer" aria-hidden="true">${t(key)}</span>`,
                )}
            </span>
        </span>
    `;
}

function headerTemplate(
    state: RoomState,
    roomName: string,
    actions: ActionCallbacks,
): TemplateResult {
    return html`
        <header class="room-header">
            <h2>${roomName}</h2>
            ${
                state.pageError
                    ? nothing
                    : html`
                          <div class="room-header-actions">
                              ${connectionStatusTemplate(state.connectionStatus)}
                              <button class="outline secondary lobby-small-btn room-leave-btn" @click=${actions.handleLeaveRoom}>${t("room.leave")}</button>
                          </div>
                      `
            }
        </header>
    `;
}

function renderRoom(page: RoomPage): void {
    const { actions, container, roomName, state } = page;
    document.title = t("page.title.with_page", { page: roomName });
    render(
        html`
            <div class="room">
                ${headerTemplate(state, roomName, actions)}
                ${noticeTemplate(state)}
                ${state.pageError ? nothing : panelsTemplate(page)}
            </div>
        `,
        container,
    );
    scrollChatToLatest(container, state.chatMessages.length);
}

export { renderRoom };
export type { RoomPage };
