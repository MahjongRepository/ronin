import { type CharacterId } from "@ronin/shared/characters";
import { type TemplateResult, html, nothing, render } from "lit-html";

import { pageFailedView } from "@/app/page-failed";
import { characterPickerTemplate } from "@/character/picker";
import { currentGamesTemplate } from "@/current-games";
import { type MessageKey, t, tParts } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import {
    type LobbyRoom,
    type LobbyRooms,
    type LobbyState,
    type SeatedTable,
    needsCharacter,
    roomPath,
    seatedTable,
} from "@/lobby/state";
import { SHORTCUT_BOT_COUNT } from "@/room/start-intent";
import { BOT_LEVELS, type BotCounts, type BotLevel, ROOM_SEATS } from "@/room/state";
import { seatNamesTemplate } from "@/seat-names";

export interface LobbyActions {
    readonly createRoom: () => void;
    readonly pickCharacter: (character: CharacterId) => void;
    readonly playWithBots: (level: BotLevel) => void;
    readonly reloadAccount: () => void;
    readonly returnToGame: () => void;
}

interface ActionsView {
    readonly botsAvailable: BotCounts | null;
    readonly creating: boolean;
    readonly held: boolean;
    readonly playing: boolean;
    readonly returning: boolean;
    readonly seated: boolean;
}

function alertTemplate(tone: "error" | "warning", key: MessageKey): TemplateResult {
    return html`<div class="lobby-alert ${tone === "warning" ? "warning" : ""}" role="alert">
        <p>${t(key)}</p>
    </div>`;
}

function seatedHint(room: SeatedTable): TemplateResult {
    const name = room.name ?? t("room.fallback_name");
    const table = html`<strong class="lobby-table-name">${name}</strong>`;
    return html`<p class="lobby-seated-hint">
        ${tParts("lobby.seated_hint", { table })}
        <a href=${roomPath(room.roomId)}>${t("lobby.back_to_table")}</a>
    </p>`;
}

function returnToGameTile(returning: boolean, actions: LobbyActions): TemplateResult {
    return html`<button
        type="button"
        class="lobby-action-tile lobby-action-tile--primary lobby-return-btn"
        ?disabled=${returning}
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
        class="lobby-action-tile lobby-bots-btn${level === "medium" ? " lobby-action-tile--primary" : ""}"
        data-level=${level}
        ?disabled=${view.creating || free < SHORTCUT_BOT_COUNT}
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

function actionsTemplate(view: ActionsView, actions: LobbyActions): TemplateResult {
    function submitCreate(event: SubmitEvent): void {
        event.preventDefault();
        actions.createRoom();
    }
    return html`<div
        class="lobby-actions${view.seated ? " lobby-actions--seated" : ""}${view.held ? " lobby-actions--held" : ""}"
        ?inert=${view.held}
    >
        ${
            view.playing
                ? returnToGameTile(view.returning, actions)
                : BOT_LEVELS.map((level) => playWithBotsTile(level, view, actions))
        }

        <form class="lobby-action-form" @submit=${submitCreate}>
            <button type="submit" class="lobby-action-tile lobby-create-btn" ?disabled=${view.playing}>
                <svg class="lobby-action-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                </svg>
                <span class="lobby-action-text">
                    <span class="lobby-action-label">${t("lobby.action.custom_table")}</span>
                    <span class="lobby-action-hint">${t("lobby.action.custom_table_hint")}</span>
                </span>
            </button>
        </form>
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
    if (isMine) {
        return html`<a href=${roomPath(room.roomId)} role="button" class="lobby-join-btn"
            >${t("lobby.back_to_table")}</a
        >`;
    }
    if (room.playerCount < ROOM_SEATS) {
        return html`<a href=${roomPath(room.roomId)} role="button" class="lobby-join-btn lobby-join-btn--ghost"
            >${t("lobby.room.join")}</a
        >`;
    }
    return html`<span class="lobby-join-btn lobby-full-badge">${t("lobby.room.full")}</span>`;
}

function roomRow(room: LobbyRoom, myRoomId: string | null, playing: boolean): TemplateResult {
    const isMine = room.roomId === myRoomId;
    return html`<li class="lobby-room-row${isMine ? " lobby-room-row--mine" : ""}">
        <span class="lobby-table-name">${room.name}</span>
        ${seatNamesTemplate(room.players.map((player) => (player.isBot ? null : player.name)))}
        ${joinTemplate(room, isMine, playing)}
    </li>`;
}

function emptyTablesHint(actions: LobbyActions): TemplateResult {
    const host = html`<button type="button" class="lobby-link-btn" @click=${actions.createRoom}>
        ${t("lobby.tables.empty_host")}
    </button>`;
    return html`<p class="lobby-empty-hint">${host}</p>`;
}

function roomsListTemplate(
    rooms: LobbyRooms,
    playing: boolean,
    actions: LobbyActions,
): TemplateResult {
    return rooms.rooms.length > 0
        ? html`<ul class="lobby-room-list">
                  ${rooms.rooms.map((room) => roomRow(room, rooms.myRoomId, playing))}
              </ul>`
        : html`<div class="lobby-empty lobby-empty--boxed">
                  <p class="lobby-empty-title">${t("lobby.tables.empty_title")}</p>
                  ${playing ? nothing : emptyTablesHint(actions)}
              </div>`;
}

function tablesTemplate(
    rooms: LobbyRooms | null,
    playing: boolean,
    actions: LobbyActions,
): TemplateResult {
    return html`<section class="lobby-section">
        <div class="lobby-section-header">
            <h2>${t("lobby.tables.title")}</h2>
            ${
                rooms && rooms.rooms.length > 0
                    ? html`<small class="lobby-table-count"
                      >${t("lobby.tables.open_count", { count: rooms.rooms.length })}</small
                  >`
                    : nothing
            }
        </div>

        ${rooms ? roomsListTemplate(rooms, playing, actions) : listLoadingTemplate("rows", 3)}
    </section>`;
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
    if (state.loadFailed) {
        return pageFailedView();
    }
    if (needsCharacter(state.account)) {
        return characterPromptTemplate(state, actions);
    }
    const held = state.account.kind !== "loaded";
    const rooms = held ? null : state.rooms;
    const seated = rooms && !state.liveGame.playing ? seatedTable(rooms) : null;
    return html`${state.account.kind === "failed" ? accountFailedAlert(actions) : nothing}
        ${state.notice ? alertTemplate("warning", state.notice) : nothing}
        ${state.createFailed ? alertTemplate("error", "lobby.error.create_failed") : nothing}
        ${state.liveGame.returnFailed ? alertTemplate("error", "common.return_failed") : nothing}
        ${seated ? seatedHint(seated) : nothing}
        ${actionsTemplate(
            {
                botsAvailable: state.botsAvailable,
                creating: state.creating,
                held,
                playing: state.liveGame.playing,
                returning: state.liveGame.returning,
                seated: seated !== null,
            },
            actions,
        )}
        ${tablesTemplate(rooms, state.liveGame.playing, actions)}
        ${currentGamesTemplate(held ? null : state.games, "lobby-games-title")}`;
}

export function renderLobby(host: HTMLElement, state: LobbyState, actions: LobbyActions): void {
    document.title = t("page.title.default");
    render(lobbyTemplate(state, actions), host);
}
