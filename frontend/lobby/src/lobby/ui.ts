import { type CharacterId } from "@ronin/shared/characters";
import { type TemplateResult, html, nothing, render } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";

import { characterPickerTemplate } from "@/character/picker";
import { currentGamesTemplate } from "@/current-games";
import { BOT_LEVELS, BOT_RANK_NAMES, type BotLevel, type GameMode } from "@/game-modes";
import { hintControl } from "@/hint";
import { type MessageKey, t, tParts } from "@/i18n";
import { loadFailedTemplate } from "@/list-loading";
import { type HomeIcon, homeIcon } from "@/lobby/home-icons-ui";
import { roadTemplate } from "@/lobby/mode-road-ui";
import { type RankedModes, type RankedWaiting, countRankedWaiting } from "@/lobby/ranked";
import { rankedTemplate } from "@/lobby/ranked-ui";
import {
    type LobbyRoom,
    type LobbyRooms,
    type LobbyState,
    type ModeBotCounts,
    type SeatedTable,
    needsCharacter,
    roomPath,
    seatedTable,
    shownRooms,
} from "@/lobby/state";
import { modeSwitchTemplate } from "@/mode-switch";
import { handOverJoinedMode } from "@/room/joined-mode";
import { type LastTable, lastTableMode } from "@/room/last-table";
import { seatNamesTemplate } from "@/seat-names";
import { gameLoaderTemplate } from "@/session";
import { TURBO, tableLabelPartsBesideTurboBadge, tableSummaryParts } from "@/table-settings";
import { liveWarningText } from "@/table-settings-ui";
import { turboBadge } from "@/turbo-badge";

export interface LobbyActions {
    readonly createRoom: (mode: GameMode) => void;
    readonly pickCharacter: (character: CharacterId) => void;
    readonly playLastTable: () => void;
    readonly playWithBots: (mode: GameMode, level: BotLevel) => void;
    readonly reloadAccount: () => void;
    readonly removeLastTable: () => void;
    readonly retryGames: () => void;
    readonly returnToGame: () => void;
    readonly showMode: (mode: GameMode) => void;
}

interface ActionsView {
    readonly botsAvailable: ModeBotCounts | null;
    readonly creating: GameMode | null;
    readonly held: boolean;
    readonly isGuest: boolean;
    readonly lastTable: LastTable | null;
    readonly maintenance: boolean;
    readonly playing: boolean;
    readonly ranked: RankedModes | null;
    readonly rankedWaiting: RankedWaiting;
    readonly returning: boolean;
    readonly seated: boolean;
    readonly shownMode: GameMode;
}

function alertTemplate(tone: "error" | "warning", key: MessageKey): TemplateResult {
    return html`<div class="lobby-alert ${tone === "warning" ? "warning" : ""}" role="alert">
        <p>${t(key)}</p>
    </div>`;
}

function maintenanceNotice(): TemplateResult {
    return html`<div class="lobby-alert warning lobby-maintenance" role="status">
        <p class="lobby-maintenance-title">${t("lobby.maintenance.title")}</p>
        <p>${t("lobby.maintenance.text")}</p>
    </div>`;
}

function seatedHint(room: SeatedTable, creating: boolean): TemplateResult {
    const name = room.name ?? t("room.fallback_name");
    const table = html`<strong class="lobby-table-name">${name}</strong>`;
    function handOverMode(): void {
        if (room.mode !== null) {
            handOverJoinedMode(room.roomId, room.mode);
        }
    }
    return html`<p class="lobby-seated-hint" ?inert=${creating}>
        ${tParts("lobby.seated_hint", { table })}
        <a href=${roomPath(room.roomId)} @click=${handOverMode}>${t("lobby.back_to_table")}</a>
    </p>`;
}

function returnToGameTile(view: ActionsView, actions: LobbyActions): TemplateResult {
    const { returning } = view;
    return html`<button
        type="button"
        class="lobby-return-btn"
        ?disabled=${returning || view.creating !== null}
        aria-busy=${returning ? "true" : "false"}
        @click=${actions.returnToGame}
    >
        <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 5l11 7-11 7z" stroke-linejoin="round" />
        </svg>
        <span class="lobby-action-text">
            <span class="lobby-action-label">${t("lobby.action.return_to_game")}</span>
            <span class="lobby-action-hint">${t("lobby.action.return_to_game_hint")}</span>
        </span>
    </button>`;
}

const BOT_LEVEL_LABEL = {
    easy: "lobby.bots.easy",
    hard: "lobby.bots.hard",
    medium: "lobby.bots.medium",
} as const satisfies Readonly<Record<BotLevel, MessageKey>>;

const MODE_ICON: Readonly<Record<GameMode["gameType"], HomeIcon>> = {
    hanchan: "four-players",
    sanma_hanchan: "three-players",
};

const HARD_BOTS_HINT: Readonly<Record<GameMode["gameType"], MessageKey>> = {
    hanchan: "lobby.action.hard_bots_hint",
    sanma_hanchan: "lobby.action.hard_sanma_bots_hint",
};

function botsHint(mode: GameMode): string {
    return [
        t("lobby.action.easy_bots_hint"),
        t("lobby.action.medium_bots_hint"),
        t(HARD_BOTS_HINT[mode.gameType]),
    ].join("\n");
}

function labelPartsTemplate(parts: readonly (string | TemplateResult)[]): TemplateResult {
    return html`<span class="lobby-label-parts"
        >${parts.map((part) => html`<span class="lobby-label-part">${part}</span> `)}</span
    >`;
}

function roomLabelTemplate(parts: readonly (string | TemplateResult)[]): TemplateResult {
    return html`<span class="lobby-room-label">${labelPartsTemplate(parts)}</span>`;
}

const BOTS_TITLE_ID = "lobby-bots-title";
const BOTS_START_ID = "lobby-bots-start";

function botLevelButton(
    mode: GameMode,
    level: BotLevel,
    view: ActionsView,
    actions: LobbyActions,
): TemplateResult {
    const free = view.botsAvailable?.[mode.gameType][level] ?? 0;
    const closed = view.maintenance || view.creating !== null || free < mode.seatCount - 1;
    return html`<button
        type="button"
        class="secondary lobby-choice-btn lobby-bots-btn"
        data-level=${level}
        aria-describedby="${BOTS_TITLE_ID} ${BOTS_START_ID}"
        ?disabled=${closed}
        @click=${() => actions.playWithBots(mode, level)}
    >
        <span>${t(BOT_LEVEL_LABEL[level])}</span>
        <span class="lobby-bot-rank">${t(BOT_RANK_NAMES[level])}</span>
    </button>`;
}

function botsTemplate(mode: GameMode, view: ActionsView, actions: LobbyActions): TemplateResult {
    return html`<section class="lobby-bots" aria-labelledby=${BOTS_TITLE_ID}>
        <div class="lobby-section-header">
            <h2 id=${BOTS_TITLE_ID}>${t("lobby.bots.title")} · ${t(mode.playersKey)}</h2>
            ${hintControl(botsHint(mode))}
        </div>
        <div class="lobby-choices">
            <div class="lobby-bot-levels">
                ${BOT_LEVELS.map((level) => botLevelButton(mode, level, view, actions))}
                <span id=${BOTS_START_ID} class="lobby-action-hint"
                    >${t("lobby.bots.starts_at_once")}</span
                >
            </div>
            ${createTableTemplate(mode, view, actions)}
        </div>
    </section>`;
}

const MIX_PART = {
    easy: "lobby.last_table.mix_easy",
    hard: "lobby.last_table.mix_hard",
    medium: "lobby.last_table.mix_medium",
} as const satisfies Readonly<Record<BotLevel, MessageKey>>;

function mixParts({ bots }: LastTable): string[] {
    return BOT_LEVELS.toReversed()
        .map((level) => ({ count: bots[level] ?? 0, level }))
        .filter(({ count }) => count > 0)
        .map(({ count, level }) => t(MIX_PART[level], { count }));
}

function lastTableTemplate(
    last: LastTable,
    view: ActionsView,
    actions: LobbyActions,
): TemplateResult {
    const mode = lastTableMode(last);
    const warning = liveWarningText(last.table);
    return html`<section class="last-table" aria-labelledby="last-table-title">
        <h2 id="last-table-title" class="last-table-title">${t("lobby.last_table.title")} · ${t(mode.playersKey)}</h2>
        <p id="last-table-about" class="last-table-about">
            <span class="last-table-mix"
                >${mixParts(last).map((part) => html`<span class="last-table-mix-part">${part}</span> `)}</span
            >
            ${roomLabelTemplate([
                ...tableSummaryParts(last.table, mode),
                ...(warning === null
                    ? []
                    : [html`<span class="room-live-warning">${warning}</span>`]),
            ])}
        </p>
        <button
            type="button"
            class="secondary last-table-btn"
            aria-describedby="last-table-about"
            ?disabled=${view.maintenance || view.creating !== null}
            @click=${actions.playLastTable}
        >
            ${t("lobby.last_table.play_again")}
        </button>
        <button
            type="button"
            class="last-table-remove"
            title=${t("lobby.last_table.remove")}
            aria-label=${t("lobby.last_table.remove")}
            @click=${actions.removeLastTable}
        >
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 1l10 10M11 1 1 11" /></svg>
        </button>
    </section>`;
}

function createTableTemplate(
    mode: GameMode,
    view: ActionsView,
    actions: LobbyActions,
): TemplateResult {
    const opening = view.creating === mode;
    const openingOther = view.creating !== null && !opening;
    return html`<div class="lobby-choice lobby-custom">
        <span class="lobby-action-text">
            <span id="lobby-custom-label" class="lobby-action-label"
                >${t("lobby.action.custom_table")}</span
            >
            <span id="lobby-custom-hint" class="lobby-action-hint"
                >${t(opening ? "lobby.action.opening_table" : "lobby.action.custom_table_hint")}</span
            >
        </span>
        <button
            type="button"
            class="secondary lobby-choice-btn lobby-create-btn"
            aria-describedby="lobby-custom-label lobby-custom-hint"
            ?disabled=${view.maintenance || openingOther}
            aria-busy=${opening ? "true" : "false"}
            aria-disabled=${opening ? "true" : nothing}
            @click=${() => actions.createRoom(mode)}
        >
            ${t("lobby.action.create")}
        </button>
    </div>`;
}

function modeTabLabel(mode: GameMode, view: ActionsView): TemplateResult {
    const waiting =
        mode === view.shownMode || view.isGuest ? 0 : countRankedWaiting(mode, view.rankedWaiting);
    return html`<span class="lobby-mode-tab-label"
            ><svg class="lobby-mode-check" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2.5 8.6 6.3 12.4 13.5 4" /></svg
            >${t(mode.playersKey)}</span
        >
        ${
            waiting === 0
                ? nothing
                : html`<span class="lobby-ranked-waiting"
                      >${t("ranked.waiting", { count: waiting })}</span
                  >`
        }`;
}

function actionsTemplate(view: ActionsView, actions: LobbyActions): TemplateResult {
    const state = `${view.seated ? " lobby-actions--seated" : ""}${view.held ? " lobby-actions--held" : ""}`;
    if (view.playing) {
        return html`<div class="lobby-actions${state}" ?inert=${view.held}>
            ${returnToGameTile(view, actions)}
        </div>`;
    }
    const mode = view.shownMode;
    return html`<div class="lobby-actions${state}" ?inert=${view.held}>
        <div class="lobby-mode-tabs">
            ${modeSwitchTemplate(mode, actions.showMode, (tab) => modeTabLabel(tab, view))}
            ${homeIcon(MODE_ICON[mode.gameType])}${roadTemplate()}
        </div>
        <div class="lobby-mode" data-mode=${mode.gameType}>
            ${botsTemplate(mode, view, actions)}
            ${rankedTemplate(mode, {
                closed: view.maintenance || view.creating !== null,
                isGuest: view.isGuest,
                modeUnlessLoading: view.ranked?.[mode.gameType] ?? null,
                waiting: view.rankedWaiting,
            })}
        </div>
        ${view.lastTable === null ? nothing : lastTableTemplate(view.lastTable, view, actions)}
    </div>`;
}

function joinTemplate(
    room: LobbyRoom,
    isMine: boolean,
    playing: boolean,
): TemplateResult | typeof nothing {
    if (playing) {
        return nothing;
    }
    function handOverMode(): void {
        handOverJoinedMode(room.roomId, room.mode);
    }
    if (isMine) {
        return html`<a href=${roomPath(room.roomId)} class="lobby-link-btn lobby-join-btn" @click=${handOverMode}
            >${t("lobby.back_to_table")}</a
        >`;
    }
    if (room.playerCount < room.mode.seatCount) {
        return html`<a href=${roomPath(room.roomId)} class="lobby-link-btn lobby-join-btn lobby-join-btn--ghost" @click=${handOverMode}
            >${t("lobby.room.join")}</a
        >`;
    }
    return html`<span class="lobby-join-btn lobby-full-badge">${t("lobby.room.full")}</span>`;
}

function roomRow(room: LobbyRoom, myRoomId: string | null, playing: boolean): TemplateResult {
    const isMine = room.roomId === myRoomId;
    const labelParts = tableLabelPartsBesideTurboBadge(room.table, room.mode);
    return html`<li class="lobby-room-row${isMine ? " lobby-room-row--mine" : ""}">
        <span class="lobby-room-lead">
            <span class="lobby-room-title">
                <span class="lobby-table-name">${room.name}</span>
                ${room.table.timer === TURBO ? turboBadge() : nothing}
            </span>
            ${labelParts.length === 0 ? nothing : roomLabelTemplate(labelParts)}
        </span>
        ${seatNamesTemplate(
            room.players.map((player) => (player.isBot ? null : player.name)),
            room.mode,
        )}
        ${joinTemplate(room, isMine, playing)}
    </li>`;
}

function tablesTemplate(
    rooms: LobbyRooms | null,
    playing: boolean,
    creating: boolean,
): TemplateResult | typeof nothing {
    if (rooms === null || rooms.rooms.length === 0) {
        return nothing;
    }
    return html`<section class="lobby-section lobby-tables" ?inert=${creating}>
        <div class="lobby-section-header">
            <h2>${t("lobby.tables.title")}</h2>
            <small class="lobby-table-count"
                >${t("lobby.tables.open_count", { count: rooms.rooms.length })}</small
            >
        </div>
        <ul class="lobby-room-list">
            ${repeat(
                rooms.rooms,
                (room) => room.roomId,
                (room) => roomRow(room, rooms.myRoomId, playing),
            )}
        </ul>
    </section>`;
}

function tablesFailedTemplate(actions: LobbyActions): TemplateResult {
    return html`<section class="lobby-section lobby-tables">
        <div class="lobby-section-header">
            <h2>${t("lobby.tables.title")}</h2>
        </div>
        <div class="lobby-empty lobby-empty--boxed" role="alert">
            <p class="lobby-empty-title">${t("lobby.tables.unavailable")}</p>
            <p class="lobby-empty-hint">
                <button type="button" class="lobby-empty-retry" @click=${actions.retryGames}>
                    ${t("current_games.retry")}
                </button>
            </p>
        </div>
    </section>`;
}

function listsTemplate(
    state: LobbyState,
    rooms: LobbyRooms | null,
    actions: LobbyActions,
): TemplateResult {
    if (state.loadFailed) {
        return tablesFailedTemplate(actions);
    }
    const onlyRankedFailed =
        state.rankedLoadFailed && !state.gamesUnavailable && !state.liveGame.playing;
    return html`${onlyRankedFailed ? html`<section class="lobby-section">${loadFailedTemplate("ranked.unavailable", actions.retryGames)}</section>` : nothing}
        ${tablesTemplate(rooms, state.liveGame.playing, state.creating !== null)}
        ${currentGamesTemplate(
            state.account.kind === "loaded" ? state.games : null,
            "lobby-games-title",
            {
                online: state.online,
                retryUnavailable: state.gamesUnavailable ? actions.retryGames : null,
            },
        )}`;
}

function characterPromptTemplate(state: LobbyState, actions: LobbyActions): TemplateResult {
    return html`<section class="lobby-section character-prompt">
        <div class="lobby-section-header">
            <h2>${t("character.prompt.title")}</h2>
        </div>
        <p class="lobby-muted">${t("character.prompt.hint")}</p>
        ${state.characterSaveFailed ? alertTemplate("error", "character.save_failed") : nothing}
        ${characterPickerTemplate({
            busy: state.characterSaving,
            onPick: actions.pickCharacter,
            selected: null,
        })}
    </section>`;
}

function accountFailedAlert(actions: LobbyActions): TemplateResult {
    return html`<div class="lobby-alert" role="alert">
        <p>${t("character.load_failed")}</p>
        <p>
            <button type="button" class="outline" @click=${actions.reloadAccount}>
                ${t("common.reload")}
            </button>
        </p>
    </div>`;
}

function lobbyTemplate(state: LobbyState, actions: LobbyActions): TemplateResult {
    if (state.botGame !== null) {
        return gameLoaderTemplate(state.botGame.openGame);
    }
    if (needsCharacter(state.account)) {
        return html`${state.maintenance ? maintenanceNotice() : nothing}
        ${characterPromptTemplate(state, actions)}`;
    }
    const held = state.account.kind !== "loaded";
    const rooms = held ? null : shownRooms(state);
    const seated = rooms && !state.liveGame.playing ? seatedTable(rooms) : null;
    return html`${state.maintenance ? maintenanceNotice() : nothing}
        ${state.account.kind === "failed" ? accountFailedAlert(actions) : nothing}
        ${state.notice ? alertTemplate("warning", state.notice) : nothing}
        ${state.failure ? alertTemplate("error", state.failure) : nothing}
        ${state.liveGame.returnFailed ? alertTemplate("error", "common.return_failed") : nothing}
        ${seated ? seatedHint(seated, state.creating !== null) : nothing}
        ${actionsTemplate(
            {
                botsAvailable: state.botsAvailable,
                creating: state.creating?.mode ?? null,
                held,
                isGuest: state.account.kind === "loaded" && state.account.user?.isGuest === true,
                lastTable: state.lastTable,
                maintenance: state.maintenance,
                playing: state.liveGame.playing,
                ranked: state.ranked,
                rankedWaiting: state.rankedWaiting,
                returning: state.liveGame.returning,
                seated: seated !== null,
                shownMode: state.shownMode,
            },
            actions,
        )}
        ${listsTemplate(state, rooms, actions)}`;
}

export function renderLobby(host: HTMLElement, state: LobbyState, actions: LobbyActions): void {
    document.title = t("page.title.default");
    render(lobbyTemplate(state, actions), host);
}
