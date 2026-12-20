import { type TemplateResult, html, nothing, render, svg } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";

import { chatComposerTemplate, chatLogTemplate, scrollChatToLatest } from "@/chat";
import { type MessageKey, formatList, t } from "@/i18n";
import { OCCUPANCY } from "@/occupancy-errors";
import { describeRoomError } from "@/room/errors";
import { type ActionCallbacks } from "@/room/handlers";
import {
    BOT_LEVELS,
    type BotLevel,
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
    canChangeBot,
    canEditSeats,
    canSendStart,
    countFreeBots,
    countPicks,
    countSeated,
    countUnpickedSeats,
    findShortLevel,
    getChatTab,
    getMyReadyState,
    getSeatBot,
    getShownTab,
    isChatShown,
    isConnectionLost,
    isMe,
    isSeated,
    isWaitingForSeat,
    mayRejoinWithinASecond,
    offersBots,
    offersKick,
} from "@/room/state";
import {
    tableControlsTemplate,
    tableSettingsTemplate,
    tableSummaryTemplate,
} from "@/room/table-settings-ui";
import { gameLoaderTemplate } from "@/session";
import { selectTabByKey } from "@/tablist";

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

const SHARE_OUTCOME_LABEL: Readonly<Record<ShareOutcome, MessageKey>> = {
    copied: "room.share.copied",
    failed: "room.share.failed",
};

const SHORT_BOTS_BLOCKER = {
    hard: "room.start_blocker.hard_short",
    medium: "room.start_blocker.medium_short",
} as const satisfies Readonly<Record<BotLevel, MessageKey>>;

const WIDE_TABS: readonly RoomTab[] = ["players", "settings"];
const NARROW_TABS: readonly RoomTab[] = ["players", "chat", "settings"];

interface RoomPage {
    actions: ActionCallbacks;
    chatMaxLength: number;
    container: HTMLElement;
    mountKey: symbol;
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
    seat: number,
): TemplateResult {
    const { label, tone } = seatStatus(player);
    const kickable = offersKick(state, player);
    const confirmingKick = kickable && state.kickCandidate === player.name;
    const me = isMe(state, player);
    return html`
        <li class="room-player-item ${me ? "me" : ""}" data-seat=${seat} tabindex="-1" aria-current=${me ? "true" : nothing}>
            <span class="room-player-status room-seat-mark person" role="img" title=${label} aria-label=${label}>
                ${initialOf(player.name)}
            </span>
            <span class="room-player-name">${player.name}</span>
            ${confirmingKick ? kickConfirmTemplate(state, actions, player) : seatTrailing(player, label, tone)}
            ${kickable && !confirmingKick ? kickAskTemplate(state, actions, player) : nothing}
        </li>
    `;
}

function openSeatRowTemplate(
    seat: number,
    controls: TemplateResult | typeof nothing,
): TemplateResult {
    const label = t("room.seat.open");
    return html`
        <li class="room-player-item open" data-seat=${seat} tabindex="-1">
            <span class="room-player-status room-seat-mark open" role="img" title=${label} aria-label=${label}></span>
            ${controls === nothing ? html`<span class="room-player-name">${label}</span>` : controls}
        </li>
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

function removeBotTemplate(enabled: boolean, remove: () => void): TemplateResult {
    const label = t("room.seat.remove_bot");
    return html`
        <button class="room-seat-remove-btn"
                title=${label}
                aria-label=${label}
                ?disabled=${!enabled}
                @click=${remove}>
            ${removeIconTemplate()}
        </button>
    `;
}

function pickedSeatRowTemplate(
    seat: number,
    pick: SeatPick,
    controls: TemplateResult | typeof nothing,
): TemplateResult {
    const label = t(PICKED_LABEL[pick]);
    return html`
        <li class="room-player-item picked-bot" data-seat=${seat} tabindex="-1">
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
            ${controls}
        </li>
    `;
}

function pendingSeatsTemplate(): TemplateResult {
    return html`
        <ul class="room-player-list" aria-busy="true">
            ${Array.from(
                { length: ROOM_SEATS },
                (_seat, index) => html`
                    <li class="room-player-item open">
                        <span class="room-seat-mark open"></span>
                        <span class="room-player-name">${index === 0 ? t("room.taking_seat") : nothing}</span>
                    </li>
                `,
            )}
        </ul>
    `;
}

function previewSeatsTemplate({ playerName }: RoomPreview): TemplateResult {
    const choices = seatChoicesTemplate(UNCOUNTED_SEAT_CHOICES, false, () => {});
    return html`
        <ul class="room-player-list" aria-busy="true">
            <li class="room-player-item me">
                <span class="room-player-status room-seat-mark person">${initialOf(playerName)}</span>
                <span class="room-player-name">${playerName}</span>
                <span class="room-player-badge room-player-badge--unconfirmed" aria-hidden="true">${t("room.seat.host")}</span>
            </li>
            ${Array.from({ length: ROOM_SEATS - 1 }, (_seat, index) => openSeatRowTemplate(index + 1, choices))}
        </ul>
    `;
}

function keepSeatFocus({ actions, container, state }: RoomPage): ActionCallbacks {
    function refocus(act: () => void, replacement: string): void {
        const focused = document.activeElement;
        act();
        if (focused?.isConnected === false) {
            container.querySelector<HTMLElement>(replacement)?.focus();
        }
    }
    return {
        ...actions,
        handleAskKick: (name) =>
            refocus(() => actions.handleAskKick(name), ".room-kick-cancel-btn"),
        handleCancelKick: () => {
            const seat = state.players.findIndex(({ name }) => name === state.kickCandidate);
            refocus(actions.handleCancelKick, `[data-seat="${seat}"] .room-kick-ask-btn`);
        },
        handleKickPlayer: (name) =>
            refocus(() => actions.handleKickPlayer(name), ".room-player-list"),
        handlePickSeat: (seat, pick) =>
            refocus(() => actions.handlePickSeat(seat, pick), `[data-seat="${seat}"]`),
        handleUnpickSeat: (seat) =>
            refocus(() => actions.handleUnpickSeat(seat), `[data-seat="${seat}"]`),
    };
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
            return playerRowTemplate(state, actions, player, seat);
        }
        const enabled = canChangeBot(state, seat);
        const bot = getSeatBot(state, seat);
        if (bot !== null) {
            return pickedSeatRowTemplate(
                seat,
                bot,
                offered
                    ? removeBotTemplate(enabled, () => actions.handleUnpickSeat(seat))
                    : nothing,
            );
        }
        return openSeatRowTemplate(
            seat,
            offered
                ? seatChoicesTemplate(seatChoices(state), enabled, (choice) =>
                      actions.handlePickSeat(seat, choice),
                  )
                : nothing,
        );
    }
    return html`<ul class="room-player-list" tabindex="-1">${state.players.map(rowTemplate)}</ul>`;
}

function startFailureTemplate({ startFailure }: RoomState): TemplateResult | typeof nothing {
    return startFailure === null
        ? nothing
        : html`<p class="room-start-failure" role="alert">${describeRoomError(startFailure)}</p>`;
}

function describeWaitingFor(state: RoomState): string | null {
    if (state.canStart) {
        return null;
    }
    const waitingFor = state.players
        .filter((player) => !player.is_bot && !player.is_owner && !player.ready)
        .map((player) => player.name);
    return waitingFor.length === 0
        ? null
        : t("room.waiting_for", { names: formatList(waitingFor) });
}

function describeOpenSeats(state: RoomState): string | null {
    const open = countUnpickedSeats(state);
    return open === 0 ? null : t("room.start_blocker.seats_open", { count: open });
}

function describeShortage(state: RoomState): string | null {
    const level = findShortLevel(state);
    if (level === undefined) {
        return null;
    }
    return t(SHORT_BOTS_BLOCKER[level], {
        count: countPicks(state, level),
        free: state.botsAvailable[level],
    });
}

function describeStartBlocker(state: RoomState): string | null {
    return describeOpenSeats(state) ?? describeWaitingFor(state) ?? describeShortage(state);
}

function describeAction(state: RoomState): string | null {
    if (isWaitingForSeat(state)) {
        return state.reconnecting ? t("room.hint.reconnecting") : t("room.hint.connecting");
    }
    if (!canAct(state)) {
        return null;
    }
    if (state.isOwner) {
        return state.startPending ? null : describeStartBlocker(state);
    }
    if (state.readyCleared) {
        return t("room.hint.settings_changed");
    }
    return getMyReadyState(state) ? t("room.hint.ready") : t("room.hint.not_ready");
}

function actionButtonTemplate(
    state: RoomState,
    actions: ActionCallbacks,
    hint: string | null,
): TemplateResult {
    if (!isSeated(state)) {
        return html`<button class="room-start-btn" disabled>${t("room.start")}</button>`;
    }
    const enabled = canAct(state);
    const describedBy = hint === null ? nothing : "room-action-hint";
    if (state.isOwner) {
        return html`
            <button class="room-start-btn"
                    ?disabled=${
                        !enabled ||
                        state.startPending ||
                        !canSendStart(state) ||
                        findShortLevel(state) !== undefined
                    }
                    aria-busy=${state.startPending ? "true" : "false"}
                    aria-describedby=${describedBy}
                    @click=${actions.handleStartGame}>
                ${state.startPending ? t("room.starting") : t("room.start")}
            </button>
        `;
    }
    const ready = getMyReadyState(state);
    return html`
        <button class="room-ready-btn ${ready ? "outline secondary" : ""}"
                ?disabled=${!enabled}
                aria-describedby=${describedBy}
                @click=${actions.handleToggleReady}>
            ${ready ? t("room.cancel_ready") : t("room.ready")}
        </button>
    `;
}

function isHosting(state: RoomState): boolean {
    return state.isOwner || state.preview !== null;
}

function actionBarTemplate({ actions, container, state }: RoomPage): TemplateResult {
    function openTableSettings(): void {
        actions.handleSelectTab("settings");
        container.querySelector<HTMLButtonElement>("#room-tab-settings")?.focus();
    }
    const hint = describeAction(state);
    const summaryLink =
        getShownTab(state) === "settings"
            ? null
            : { editable: isHosting(state), open: openTableSettings };
    return html`
        <div class="room-action">
            ${tableSummaryTemplate(state.table, summaryLink)}
            ${actionButtonTemplate(state, actions, hint)}
            <div class="room-action-notes">
                ${startFailureTemplate(state)}
                <p class="room-action-hint ${state.readyCleared ? "notice" : ""} ${isWaitingForSeat(state) ? "waiting" : ""} ${mayRejoinWithinASecond(state) ? "late" : ""}" id="room-action-hint" role="status">${hint ?? nothing}</p>
            </div>
        </div>
    `;
}

function tabLabel(state: RoomState, tab: RoomTab): TemplateResult | string {
    switch (tab) {
        case "players": {
            const seated = countSeated(state);
            return html`${t("room.players_title")}
                <span class="room-tab-count ${seated === null ? "unknown" : ""}">${seated ?? 0}/${ROOM_SEATS}</span>`;
        }
        case "chat": {
            return t("room.chat_title");
        }
        case "settings": {
            return state.wide ? t("table_settings.title") : t("table_settings.title_short");
        }
    }
}

function unreadTemplate({ wide }: RoomState): TemplateResult {
    const label = wide ? t("room.players_chat_unread") : t("room.chat_unread");
    return html`<span class="room-tab-unread"><span class="lobby-visually-hidden">${label}</span></span>`;
}

function tabsTemplate({ actions, roomName, state }: RoomPage): TemplateResult {
    const shown = getShownTab(state);
    const chatTab = getChatTab(state);
    function tabTemplate(tab: RoomTab): TemplateResult {
        const panels =
            tab === "players" && state.wide
                ? "room-tabpanel-players room-tabpanel-chat"
                : `room-tabpanel-${tab}`;
        return html`
            <button type="button" role="tab" id="room-tab-${tab}"
                    aria-controls=${panels}
                    aria-selected=${tab === shown ? "true" : "false"}
                    tabindex=${tab === shown ? "0" : "-1"}
                    ?disabled=${roomName === null}
                    @click=${() => actions.handleSelectTab(tab)}>
                ${tabLabel(state, tab)}
                ${tab === chatTab && state.chatUnread ? unreadTemplate(state) : nothing}
            </button>
        `;
    }
    return html`
        <div class="lobby-tabs room-tabs" role="tablist" @keydown=${selectTabByKey}>
            ${(state.wide ? WIDE_TABS : NARROW_TABS).map(tabTemplate)}
        </div>
    `;
}

function settingsTemplate(state: RoomState, actions: ActionCallbacks): TemplateResult {
    return isHosting(state) && state.table !== null
        ? tableControlsTemplate(state.table, {
              change: actions.handleChangeSettings,
              enabled: canEditSeats(state),
              justSaved: state.tableSavedTimer !== null,
              save: actions.handleSaveTable,
              saveFailed: state.tableSaveFailed,
              saved: state.savedTable,
          })
        : tableSettingsTemplate(state.table);
}

function viewClass(tab: RoomTab, shown: boolean): string {
    return `room-view room-view--${tab} ${shown ? "" : "inactive"}`;
}

function viewsTemplate(page: RoomPage): TemplateResult {
    const { actions, chatMaxLength, state } = page;
    const shown = getShownTab(state);
    return html`
        <div class="room-views">
            <div class=${viewClass("players", shown === "players")} id="room-tabpanel-players" role="tabpanel" aria-labelledby="room-tab-players">
                <div class="room-panel room-players-panel">${playerListTemplate(state, keepSeatFocus(page))}</div>
            </div>
            <div class=${viewClass("chat", isChatShown(state))} id="room-tabpanel-chat" role=${state.wide ? "region" : "tabpanel"} aria-label=${t("room.chat_title")}>
                <div class="room-panel room-chat-panel">
                    ${chatLogTemplate(state.chatMessages)}
                    ${chatComposerTemplate({
                        chatMaxLength,
                        enabled: canAct(state),
                        send: actions.handleSendChat,
                    })}
                </div>
            </div>
            <div class=${viewClass("settings", shown === "settings")} id="room-tabpanel-settings" role="tabpanel" aria-labelledby="room-tab-settings">
                ${settingsTemplate(state, actions)}
            </div>
        </div>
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
                    : html`<button class="outline secondary lobby-small-btn room-leave-btn" @click=${actions.handleLeaveRoom}>${t("room.leave")}</button>`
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
        <div class="room" data-view=${getShownTab(state)}>
            ${headerTemplate(page)}
            ${noticeTemplate(state)}
            ${
                state.pageError
                    ? nothing
                    : html`${tabsTemplate(page)} ${viewsTemplate(page)} ${actionBarTemplate(page)}`
            }
        </div>
    `;
}

function renderRoom(page: RoomPage): void {
    const { container, roomName, state } = page;
    document.title = t("page.title.with_page", { page: roomName ?? t("room.fallback_name") });
    render(keyed(page.mountKey, roomTemplate(page)), container);
    scrollChatToLatest(container, state.chatMessages.length);
}

export { describeStartBlocker, renderRoom };
export type { RoomPage };
