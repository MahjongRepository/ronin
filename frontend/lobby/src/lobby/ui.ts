import { type CharacterId } from "@ronin/shared/characters";
import { type TemplateResult, html, nothing, render } from "lit-html";

import { pageFailedView } from "@/app/page-failed";
import { characterPickerTemplate } from "@/character/picker";
import { currentGamesTemplate } from "@/current-games";
import { hintedText } from "@/hint";
import { type MessageKey, t, tParts } from "@/i18n";
import {
    CUSTOM_TABLE,
    type LobbyRoom,
    type LobbyRooms,
    type LobbyState,
    type SeatedTable,
    type TableKind,
    needsCharacter,
    roomPath,
    seatedTable,
    shownRooms,
} from "@/lobby/state";
import { SHORTCUT_BOT_COUNT } from "@/room/start-intent";
import { BOT_LEVELS, type BotCounts, type BotLevel, ROOM_SEATS } from "@/room/state";
import { seatNamesTemplate } from "@/seat-names";

export interface LobbyActions {
    readonly createRoom: () => void;
    readonly pickCharacter: (character: CharacterId) => void;
    readonly playWithBots: (level: BotLevel) => void;
    readonly reloadAccount: () => void;
    readonly retryGames: () => void;
    readonly returnToGame: () => void;
}

interface ActionsView {
    readonly botsAvailable: BotCounts | null;
    readonly creating: TableKind | null;
    readonly held: boolean;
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
    return html`<p class="lobby-seated-hint" ?inert=${creating}>
        ${tParts("lobby.seated_hint", { table })}
        <a href=${roomPath(room.roomId)}>${t("lobby.back_to_table")}</a>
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

function isCreatingOther(view: ActionsView, kind: TableKind): boolean {
    return view.creating !== null && view.creating !== kind;
}

function tileHint(view: ActionsView, kind: TableKind, idle: string): string {
    return view.creating === kind ? t("lobby.action.opening_table") : idle;
}

function playWithBotsTile(
    level: BotLevel,
    view: ActionsView,
    actions: LobbyActions,
): TemplateResult {
    const free = view.botsAvailable?.[level] ?? 0;
    const busy = view.creating === level;
    return html`<button
        type="button"
        class="lobby-action-tile lobby-bots-btn${level === "medium" ? " lobby-action-tile--primary" : ""}"
        data-level=${level}
        ?disabled=${
            !busy && (view.maintenance || isCreatingOther(view, level) || free < SHORTCUT_BOT_COUNT)
        }
        aria-busy=${busy ? "true" : "false"}
        aria-disabled=${busy ? "true" : nothing}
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
            <span class="lobby-action-hint"
                >${tileHint(view, level, botsFreeHint(view.botsAvailable, level))}</span
            >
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

function actionsTemplate(view: ActionsView, actions: LobbyActions): TemplateResult {
    function submitCreate(event: SubmitEvent): void {
        event.preventDefault();
        actions.createRoom();
    }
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

        <form class="lobby-action-form" @submit=${submitCreate}>
            <button
                type="submit"
                class="lobby-action-tile lobby-create-btn"
                ?disabled=${view.playing || view.maintenance || isCreatingOther(view, CUSTOM_TABLE)}
                aria-busy=${view.creating === CUSTOM_TABLE ? "true" : "false"}
                aria-disabled=${view.creating === CUSTOM_TABLE ? "true" : nothing}
            >
                <svg class="lobby-action-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                </svg>
                <span class="lobby-action-text">
                    <span class="lobby-action-label">${t("lobby.action.custom_table")}</span>
                    <span class="lobby-action-hint"
                        >${tileHint(view, CUSTOM_TABLE, t("lobby.action.custom_table_hint"))}</span
                    >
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
            ${rooms.rooms.map((room) => roomRow(room, rooms.myRoomId, playing))}
        </ul>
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
        return html`${state.maintenance ? maintenanceNotice() : nothing}
        ${characterPromptTemplate(state, actions)}`;
    }
    const held = state.account.kind !== "loaded";
    const rooms = held ? null : shownRooms(state);
    const seated = rooms && !state.liveGame.playing ? seatedTable(rooms) : null;
    return html`${state.maintenance ? maintenanceNotice() : nothing}
        ${state.account.kind === "failed" ? accountFailedAlert(actions) : nothing}
        ${state.notice ? alertTemplate("warning", state.notice) : nothing}
        ${state.createFailed ? alertTemplate("error", "lobby.error.create_failed") : nothing}
        ${state.liveGame.returnFailed ? alertTemplate("error", "common.return_failed") : nothing}
        ${seated ? seatedHint(seated, state.creating !== null) : nothing}
        ${actionsTemplate(
            {
                botsAvailable: state.botsAvailable,
                creating: state.creating?.kind ?? null,
                held,
                maintenance: state.maintenance,
                playing: state.liveGame.playing,
                returning: state.liveGame.returning,
                seated: seated !== null,
            },
            actions,
        )}
        ${tablesTemplate(rooms, state.liveGame.playing, state.creating !== null)}
        ${currentGamesTemplate(
            held ? null : state.games,
            "lobby-games-title",
            state.gamesUnavailable ? actions.retryGames : null,
        )}`;
}

export function renderLobby(host: HTMLElement, state: LobbyState, actions: LobbyActions): void {
    document.title = t("page.title.default");
    render(lobbyTemplate(state, actions), host);
}
