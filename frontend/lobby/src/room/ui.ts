import { type TemplateResult, html, nothing, render, svg } from "lit-html";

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
    type RoomPreview,
    type RoomState,
    type RoomTab,
    type SeatPick,
    type ShareOutcome,
    TSUMOGIRI,
    canAct,
    canEditSeats,
    canSendStart,
    countFreeBots,
    describeStartBlocker,
    findShortLevel,
    getMyReadyState,
    isConnectionLost,
    isMe,
    isSeated,
    offersBots,
    offersKick,
} from "@/room/state";
import {
    tableControlsTemplate,
    tableSettingsTemplate,
    tableSummaryTemplate,
} from "@/room/table-settings-ui";
import { gameLoaderTemplate } from "@/session";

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

const SHARE_OUTCOME_LABEL: Readonly<Record<ShareOutcome, MessageKey>> = {
    copied: "room.share.copied",
    failed: "room.share.failed",
};

const ROOM_TABS: readonly RoomTab[] = ["chat", "settings"];

const TAB_LABEL: Readonly<Record<RoomTab, MessageKey>> = {
    chat: "room.chat_title",
    settings: "table_settings.title",
};

interface RoomPage {
    actions: ActionCallbacks;
    chatMaxLength: number;
    container: HTMLElement;
    roomName: string | null;
    roomUrl: string | null;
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

function initialOf(name: string): string {
    return ([...name.trim()][0] ?? "").toLocaleUpperCase();
}

function seatTrailing(player: PlayerInfo, label: string, tone: string): TemplateResult {
    if (player.is_owner) {
        return html`<span class="room-player-badge">${label}</span>`;
    }
    return html`<span class="room-player-state ${tone}" aria-hidden="true">${label}</span>`;
}

function removeIconTemplate(): TemplateResult {
    return html`
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        </svg>
    `;
}

function kickConfirmTemplate(
    state: RoomState,
    actions: ActionCallbacks,
    player: PlayerInfo,
): TemplateResult {
    return html`
        <span class="room-kick-confirm">
            <button class="lobby-small-btn room-kick-btn"
                    title=${t("room.kick.hint")}
                    ?disabled=${!canEditSeats(state)}
                    @click=${() => actions.handleKickPlayer(player.name)}>
                ${t("room.kick.confirm")}
            </button>
            <button class="outline secondary lobby-small-btn room-kick-cancel-btn" @click=${actions.handleCancelKick}>
                ${t("room.kick.cancel")}
            </button>
        </span>
    `;
}

function kickAskTemplate(
    state: RoomState,
    actions: ActionCallbacks,
    player: PlayerInfo,
): TemplateResult {
    const label = t("room.kick.ask", { name: player.name });
    return html`
        <button class="room-seat-remove-btn room-kick-ask-btn"
                title=${label}
                aria-label=${label}
                ?disabled=${!canEditSeats(state)}
                @click=${() => actions.handleAskKick(player.name)}>
            ${removeIconTemplate()}
        </button>
    `;
}

function playerRowTemplate(
    state: RoomState,
    actions: ActionCallbacks,
    player: PlayerInfo,
): TemplateResult {
    const { label, tone } = seatStatus(player);
    const me = isMe(state, player);
    const kickable = offersKick(state, player);
    const confirmingKick = kickable && state.kickCandidate === player.name;
    return html`
        <div class="room-player-item ${me ? "me" : ""}">
            <span class="room-player-status room-seat-mark person" role="img" title=${label} aria-label=${label}>
                ${initialOf(player.name)}
            </span>
            <span class="room-player-name">${player.name}</span>
            ${
                me
                    ? html`
                          <span class="room-player-badge you">${t("room.badge.you")}</span>
                      `
                    : nothing
            }
            ${confirmingKick ? kickConfirmTemplate(state, actions, player) : seatTrailing(player, label, tone)}
            ${kickable && !confirmingKick ? kickAskTemplate(state, actions, player) : nothing}
        </div>
    `;
}

function openSeatRowTemplate(controls: TemplateResult | typeof nothing): TemplateResult {
    const label = t("room.seat.open");
    return html`
        <div class="room-player-item open">
            <span class="room-player-status room-seat-mark open" role="img" title=${label} aria-label=${label}></span>
            ${controls === nothing ? html`<span class="room-player-name">${label}</span>` : controls}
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

const UNCOUNTED_SEAT_CHOICES: readonly SeatChoice[] = [
    { available: false, freeLabel: null, pick: TSUMOGIRI },
    ...BOT_LEVELS.map((level) => ({ available: false, freeLabel: "\u00a0", pick: level })),
];

function seatChoicesTemplate(
    choices: readonly SeatChoice[],
    enabled: boolean,
    onPick: (pick: SeatPick) => void,
): TemplateResult {
    return html`
        <div class="room-seat-picks">
            ${choices.map(
                ({ available, freeLabel, pick }) => html`
                    <button class="room-seat-pick-btn"
                            data-pick=${pick}
                            ?disabled=${!enabled || !available}
                            @click=${() => onPick(pick)}>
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
            <span class="room-player-status room-seat-mark bot" role="img" title=${label} aria-label=${label}>
                ${t("room.seat.bot_mark")}
            </span>
            <span class="room-player-name">
                ${label}
                ${
                    pick === TSUMOGIRI
                        ? html`<small class="room-seat-hint">${t("room.seat.tsumogiri_bot_hint")}</small>`
                        : nothing
                }
            </span>
            <button class="room-seat-remove-btn"
                    title=${remove}
                    aria-label=${remove}
                    ?disabled=${!canEditSeats(state)}
                    @click=${() => actions.handleUnpickSeat(seat)}>
                ${removeIconTemplate()}
            </button>
        </div>
    `;
}

function pendingSeatsTemplate(): TemplateResult {
    return html`
        <div class="room-player-list" aria-busy="true">
            ${Array.from(
                { length: ROOM_SEATS },
                (_seat, index) => html`
                    <div class="room-player-item open">
                        <span class="room-seat-mark open"></span>
                        <span class="room-player-name">${index === 0 ? t("room.taking_seat") : nothing}</span>
                    </div>
                `,
            )}
        </div>
    `;
}

function previewSeatsTemplate({ playerName }: RoomPreview): TemplateResult {
    const openSeat = openSeatRowTemplate(
        seatChoicesTemplate(UNCOUNTED_SEAT_CHOICES, false, () => {}),
    );
    return html`
        <div class="room-player-list" aria-busy="true">
            <div class="room-player-item me">
                <span class="room-player-status room-seat-mark person">${initialOf(playerName)}</span>
                <span class="room-player-name">${playerName}</span>
                <span class="room-player-badge you">${t("room.badge.you")}</span>
                <span class="room-player-badge room-player-badge--unconfirmed" aria-hidden="true">${t("room.seat.host")}</span>
            </div>
            ${Array.from({ length: ROOM_SEATS - 1 }, () => openSeat)}
        </div>
    `;
}

function playerListTemplate(state: RoomState, actions: ActionCallbacks): TemplateResult {
    if (state.players.length === 0) {
        return state.preview === null
            ? pendingSeatsTemplate()
            : previewSeatsTemplate(state.preview);
    }
    const offered = offersBots(state);
    function rowTemplate(player: PlayerInfo, seat: number): TemplateResult {
        if (!player.is_bot) {
            return playerRowTemplate(state, actions, player);
        }
        if (!offered) {
            return openSeatRowTemplate(nothing);
        }
        const pick = state.seatPicks.get(seat);
        return pick === undefined
            ? openSeatRowTemplate(
                  seatChoicesTemplate(seatChoices(state), canEditSeats(state), (choice) =>
                      actions.handlePickSeat(seat, choice),
                  ),
              )
            : pickedSeatRowTemplate(state, actions, { pick, seat });
    }
    return html`<div class="room-player-list">${state.players.map(rowTemplate)}</div>`;
}

function actionNotesTemplate(
    hint: string | null,
    failure: TemplateResult | typeof nothing = nothing,
): TemplateResult {
    return html`
        <div class="room-action-notes">
            ${failure}
            <p class="room-action-hint" id="room-action-hint">${hint ?? nothing}</p>
        </div>
    `;
}

function startFailureTemplate({ startFailure }: RoomState): TemplateResult | typeof nothing {
    return startFailure === null
        ? nothing
        : html`<p class="room-start-failure" role="alert">${describeRoomError(startFailure)}</p>`;
}

function actionTemplate(
    state: RoomState,
    actions: ActionCallbacks,
): TemplateResult | typeof nothing {
    if (!isSeated(state)) {
        return html`<button class="room-start-btn" disabled>${t("room.start")}</button>
            ${actionNotesTemplate(null)}`;
    }
    const enabled = canAct(state);
    if (state.isOwner) {
        const blocker = enabled && !state.startPending ? describeStartBlocker(state) : null;
        return html`
            <button class="room-start-btn"
                    ?disabled=${
                        !enabled ||
                        state.startPending ||
                        !canSendStart(state) ||
                        findShortLevel(state) !== undefined
                    }
                    aria-busy=${state.startPending ? "true" : "false"}
                    aria-describedby=${blocker ? "room-action-hint" : nothing}
                    @click=${actions.handleStartGame}>
                ${state.startPending ? t("room.starting") : t("room.start")}
            </button>
            ${actionNotesTemplate(blocker, startFailureTemplate(state))}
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
        ${actionNotesTemplate(enabled ? hint : null)}
    `;
}

function tabTemplate(state: RoomState, actions: ActionCallbacks, tab: RoomTab): TemplateResult {
    return html`
        <button type="button" role="tab" id="room-tab-${tab}"
                aria-controls="room-tabpanel-${tab}"
                aria-selected=${tab === state.tab ? "true" : "false"}
                @click=${() => actions.handleSelectTab(tab)}>
            ${t(TAB_LABEL[tab])}
            ${
                tab === "chat" && state.chatUnread
                    ? html`<span class="room-tab-unread"><span class="lobby-visually-hidden">${t("room.chat_unread")}</span></span>`
                    : nothing
            }
        </button>
    `;
}

function tabPanelClass(state: RoomState, tab: RoomTab): string {
    return tab === state.tab ? "room-tabpanel" : "room-tabpanel inactive";
}

function settingsTabTemplate(state: RoomState, actions: ActionCallbacks): TemplateResult {
    const isHost = state.isOwner || state.preview !== null;
    return isHost && state.table !== null
        ? tableControlsTemplate(state.table, {
              change: actions.handleChangeSettings,
              enabled: canEditSeats(state),
          })
        : tableSettingsTemplate(state.table);
}

function sidePanelTemplate(page: RoomPage): TemplateResult {
    const { actions, state } = page;
    return html`
        <section class="room-panel room-side-panel">
            <div class="lobby-tabs" role="tablist">
                ${ROOM_TABS.map((tab) => tabTemplate(state, actions, tab))}
            </div>
            <div class="room-tabpanels">
                <div class=${tabPanelClass(state, "chat")} id="room-tabpanel-chat" role="tabpanel" aria-labelledby="room-tab-chat">
                    ${chatLogTemplate(state.chatMessages)}
                    ${chatComposerTemplate({
                        chatMaxLength: page.chatMaxLength,
                        enabled: canAct(state),
                        send: actions.handleSendChat,
                    })}
                </div>
                <div class=${tabPanelClass(state, "settings")} id="room-tabpanel-settings" role="tabpanel" aria-labelledby="room-tab-settings">
                    ${settingsTabTemplate(state, actions)}
                </div>
            </div>
        </section>
    `;
}

function panelsTemplate(page: RoomPage): TemplateResult {
    const { actions, container, state } = page;
    function openTableSettings(): void {
        actions.handleSelectTab("settings");
        container.querySelector(".room-side-panel")?.scrollIntoView({
            behavior: "smooth",
            block: "nearest",
        });
    }
    return html`
        <div class="room-content">
            <section class="room-panel room-players-panel" aria-labelledby="room-players-title">
                <h3 class="room-panel-title" id="room-players-title">${t("room.players_title")}</h3>
                ${playerListTemplate(state, actions)}
                <div class="room-action">
                    ${tableSummaryTemplate(state.table, openTableSettings)}
                    ${actionTemplate(state, actions)}
                </div>
            </section>
            ${sidePanelTemplate(page)}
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

function shareIconTemplate(outcome: ShareOutcome | null): TemplateResult {
    const strokes = {
        copied: svg`<path d="M3 8.5l3 3 7-7"/>`,
        failed: svg`<path d="M4 4l8 8M12 4l-8 8"/>`,
    };
    return html`
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"
             stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
            ${
                outcome === null
                    ? svg`<circle cx="12" cy="3.5" r="2"/><circle cx="4" cy="8" r="2"/>
                          <circle cx="12" cy="12.5" r="2"/><path d="M5.8 7l4.4-2.5M5.8 9l4.4 2.5"/>`
                    : strokes[outcome]
            }
        </svg>
    `;
}

function shareButtonTemplate(page: RoomPage): TemplateResult {
    const { actions, roomName, roomUrl, state } = page;
    const outcome = state.shareOutcome === null ? null : t(SHARE_OUTCOME_LABEL[state.shareOutcome]);
    const text =
        roomUrl === null || roomName === null
            ? null
            : t("room.share.text", { name: roomName, rules: t("game_type.hanchan"), url: roomUrl });
    return html`
        <button class="outline secondary lobby-small-btn room-share-btn"
                aria-label=${t("room.share.invite")}
                data-outcome=${state.shareOutcome ?? nothing}
                title=${t("room.share.hint")}
                ?disabled=${text === null}
                @click=${() => text !== null && actions.handleShareRoom(text)}>
            ${shareIconTemplate(state.shareOutcome)}
            <span class="room-share-text" aria-hidden="true">${outcome ?? t("room.share.invite")}</span>
        </button>
        <span class="lobby-visually-hidden" role="status">${outcome ?? nothing}</span>
    `;
}

function headerTemplate(page: RoomPage): TemplateResult {
    const { actions, roomName, state } = page;
    return html`
        <header class="room-header">
            <div class="room-title">
                ${
                    roomName === null
                        ? html`<h2 class="room-name-unknown">\u00a0</h2>`
                        : html`<h2>${roomName}</h2>`
                }
                ${state.pageError ? nothing : shareButtonTemplate(page)}
            </div>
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

function roomTemplate(page: RoomPage): TemplateResult {
    const { state } = page;
    if (state.handedOff && state.pageError === null) {
        return gameLoaderTemplate(
            state.gameReopen?.offered === true ? page.actions.handleReopenGame : null,
        );
    }
    return html`
        <div class="room">
            ${headerTemplate(page)}
            ${noticeTemplate(state)}
            ${state.pageError ? nothing : panelsTemplate(page)}
        </div>
    `;
}

function renderRoom(page: RoomPage): void {
    const { container, roomName, state } = page;
    document.title = t("page.title.with_page", { page: roomName ?? t("room.fallback_name") });
    render(roomTemplate(page), container);
    scrollChatToLatest(container, state.chatMessages.length);
}

export { renderRoom };
export type { RoomPage };
