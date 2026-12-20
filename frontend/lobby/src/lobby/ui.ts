import { type CharacterId } from "@ronin/shared/characters";
import { type TemplateResult, html, nothing, render } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";

import { characterPickerTemplate } from "@/character/picker";
import { currentGamesTemplate } from "@/current-games";
import { BOT_LEVELS, type BotLevel, FOUR_PLAYER, type GameMode, SANMA } from "@/game-modes";
import { hintedText } from "@/hint";
import { type MessageKey, t, tParts } from "@/i18n";
import {
    type LobbyRoom,
    type LobbyRooms,
    type LobbyState,
    SHORTCUT_BOT_COUNT,
    type SeatedTable,
    needsCharacter,
    roomPath,
    seatedTable,
    shownRooms,
} from "@/lobby/state";
import { modeBadgeTemplate } from "@/mode-badge";
import { handOverJoinedMode } from "@/room/joined-mode";
import { type LastTable } from "@/room/last-table";
import { type BotCounts, type SeatPick, TSUMOGIRI } from "@/room/state";
import { tableLabelParts, tableSummaryParts } from "@/room/table-settings";
import { liveWarningText } from "@/room/table-settings-ui";
import { seatNamesTemplate } from "@/seat-names";
import { gameLoaderTemplate } from "@/session";

export interface LobbyActions {
    readonly createRoom: (mode: GameMode) => void;
    readonly pickCharacter: (character: CharacterId) => void;
    readonly playLastTable: () => void;
    readonly playWithBots: (level: BotLevel) => void;
    readonly reloadAccount: () => void;
    readonly removeLastTable: () => void;
    readonly retryGames: () => void;
    readonly returnToGame: () => void;
}

interface ActionsView {
    readonly botsAvailable: BotCounts | null;
    readonly creating: GameMode | null;
    readonly held: boolean;
    readonly lastTable: LastTable | null;
    readonly maintenance: boolean;
    readonly playing: boolean;
    readonly returning: boolean;
    readonly seated: boolean;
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
        class="lobby-action-tile lobby-action-tile--primary lobby-return-btn"
        ?disabled=${returning || view.creating !== null}
        aria-busy=${returning ? "true" : "false"}
        @click=${actions.returnToGame}
    >
        <svg class="lobby-action-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M8 5l11 7-11 7z" stroke-linejoin="round" />
        </svg>
        <span class="lobby-action-text">
            <span class="lobby-action-label">${t("lobby.action.return_to_game")}</span>
            <span class="lobby-action-hint">${t("lobby.action.return_to_game_hint")}</span>
        </span>
    </button>`;
}

const PLAY_WITH_BOTS_LABEL: Readonly<Record<BotLevel, MessageKey>> = {
    hard: "lobby.action.play_hard_bots",
    medium: "lobby.action.play_medium_bots",
};

const BOTS_STRENGTH: Readonly<Record<BotLevel, MessageKey>> = {
    hard: "lobby.action.hard_bots_strength",
    medium: "lobby.action.medium_bots_strength",
};

const BOTS_HINT: Readonly<Record<BotLevel, MessageKey>> = {
    hard: "lobby.action.hard_bots_hint",
    medium: "lobby.action.medium_bots_hint",
};

function botsFreeHint(botsAvailable: BotCounts | null, level: BotLevel): string {
    return botsAvailable === null
        ? "\u00a0"
        : t("lobby.action.bots_free", { count: botsAvailable[level] });
}

function playWithBotsTile(
    level: BotLevel,
    view: ActionsView,
    actions: LobbyActions,
): TemplateResult {
    const free = view.botsAvailable?.[level] ?? 0;
    return html`<button
        type="button"
        class="lobby-action-tile lobby-action-tile--primary lobby-bots-btn"
        data-level=${level}
        ?disabled=${view.maintenance || view.creating !== null || free < SHORTCUT_BOT_COUNT}
        @click=${() => actions.playWithBots(level)}
    >
        <svg class="lobby-action-icon" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="5" r="2.25" />
            <circle cx="19" cy="12" r="2.25" />
            <circle cx="12" cy="19" r="2.25" />
            <circle cx="5" cy="12" r="2.25" />
        </svg>
        <span class="lobby-action-text">
            <span class="lobby-action-label">${t(PLAY_WITH_BOTS_LABEL[level])}</span>
            <span class="lobby-action-hint">${botsFreeHint(view.botsAvailable, level)}</span>
        </span>
    </button>`;
}

function botsIntroTemplate(held: boolean, maintenance: boolean): TemplateResult {
    return html`<div class="lobby-actions-intro${held ? " lobby-actions--held" : ""}">
        ${maintenance ? nothing : html`<p>${t("lobby.action.bots_intro")}</p>`}
        <ul class="lobby-bots-levels">
            ${BOT_LEVELS.map(
                (level) =>
                    html`<li>${hintedText(t(BOTS_STRENGTH[level]), t(BOTS_HINT[level]))}</li>`,
            )}
        </ul>
    </div>`;
}

const MIX_PART = {
    hard: "lobby.last_table.mix_hard",
    medium: "lobby.last_table.mix_medium",
    tsumogiri: "lobby.last_table.mix_tsumogiri",
} as const satisfies Readonly<Record<SeatPick, MessageKey>>;

function settingsLabelTemplate(parts: readonly (string | TemplateResult)[]): TemplateResult {
    return html`<span class="lobby-room-label"
        >${parts.map((part) => html`<span class="lobby-room-label-part">${part}</span> `)}</span
    >`;
}

function mixParts({ bots, tsumogiri }: LastTable): string[] {
    const counts: { readonly count: number; readonly pick: SeatPick }[] = [
        ...BOT_LEVELS.toReversed().map((level) => ({ count: bots[level] ?? 0, pick: level })),
        { count: tsumogiri, pick: TSUMOGIRI },
    ];
    return counts
        .filter(({ count }) => count > 0)
        .map(({ count, pick }) => t(MIX_PART[pick], { count }));
}

function lastTableTemplate(
    last: LastTable,
    view: ActionsView,
    actions: LobbyActions,
): TemplateResult {
    const warning = liveWarningText(last.table);
    return html`<section
        class="last-table${view.seated ? " last-table--seated" : ""}${view.held ? " lobby-actions--held" : ""}"
        aria-labelledby="last-table-title"
        ?inert=${view.held}
    >
        <h2 id="last-table-title" class="last-table-title">${t("lobby.last_table.title")}</h2>
        <p id="last-table-about" class="last-table-about">
            <span class="last-table-mix"
                >${mixParts(last).map((part) => html`<span class="last-table-mix-part">${part}</span> `)}</span
            >
            ${settingsLabelTemplate([
                ...tableSummaryParts(last.table, FOUR_PLAYER),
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

interface CreateTile {
    readonly className: string;
    readonly hintKey: MessageKey;
    readonly labelKey: MessageKey;
    readonly mode: GameMode;
}

const CREATE_TILES: readonly CreateTile[] = [
    {
        className: "lobby-create-btn",
        hintKey: "lobby.action.custom_table_hint",
        labelKey: "lobby.action.custom_table",
        mode: FOUR_PLAYER,
    },
    {
        className: "lobby-sanma-btn",
        hintKey: "lobby.action.sanma_table_hint",
        labelKey: "lobby.action.sanma_table",
        mode: SANMA,
    },
];

function createTableTile(
    { className, hintKey, labelKey, mode }: CreateTile,
    view: ActionsView,
    actions: LobbyActions,
): TemplateResult {
    function submitCreate(event: SubmitEvent): void {
        event.preventDefault();
        actions.createRoom(mode);
    }
    const opening = view.creating === mode;
    const openingOther = view.creating !== null && !opening;
    return html`<form class="lobby-action-form" @submit=${submitCreate}>
        <button
            type="submit"
            class="lobby-action-tile ${className}"
            ?disabled=${view.playing || view.maintenance || openingOther}
            aria-busy=${opening ? "true" : "false"}
            aria-disabled=${opening ? "true" : nothing}
        >
            <svg class="lobby-action-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
            </svg>
            <span class="lobby-action-text">
                <span class="lobby-action-label">${t(labelKey)}</span>
                <span class="lobby-action-hint"
                    >${t(opening ? "lobby.action.opening_table" : hintKey)}</span
                >
            </span>
        </button>
    </form>`;
}

function actionsTemplate(view: ActionsView, actions: LobbyActions): TemplateResult {
    return html`${view.playing ? nothing : botsIntroTemplate(view.held, view.maintenance)}
        <div
        class="lobby-actions${view.seated ? " lobby-actions--seated" : ""}${view.held ? " lobby-actions--held" : ""}"
        ?inert=${view.held}
    >
        ${
            view.playing
                ? returnToGameTile(view, actions)
                : BOT_LEVELS.map((level) => playWithBotsTile(level, view, actions))
        }
        ${CREATE_TILES.map((tile) => createTableTile(tile, view, actions))}
    </div>
        ${view.playing || view.lastTable === null ? nothing : lastTableTemplate(view.lastTable, view, actions)}`;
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
    return html`<li class="lobby-room-row${isMine ? " lobby-room-row--mine" : ""}">
        <span class="lobby-room-lead">
            <span class="lobby-room-title">
                <span class="lobby-table-name">${room.name}</span>${modeBadgeTemplate(room.mode)}
            </span>
            ${settingsLabelTemplate(tableLabelParts(room.table))}
        </span>
        ${seatNamesTemplate(room.players.map((player) => (player.isBot ? null : player.name)))}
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
    return html`${tablesTemplate(rooms, state.liveGame.playing, state.creating !== null)}
        ${currentGamesTemplate(
            state.account.kind === "loaded" ? state.games : null,
            "lobby-games-title",
            state.gamesUnavailable ? actions.retryGames : null,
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
                lastTable: state.lastTable,
                maintenance: state.maintenance,
                playing: state.liveGame.playing,
                returning: state.liveGame.returning,
                seated: seated !== null,
            },
            actions,
        )}
        ${listsTemplate(state, rooms, actions)}`;
}

export function renderLobby(host: HTMLElement, state: LobbyState, actions: LobbyActions): void {
    document.title = t("page.title.default");
    render(lobbyTemplate(state, actions), host);
}
