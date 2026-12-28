import { stickerPlateFocusKey } from "@/entities/table";

import { takesIntent } from "./intents";
import { decisionOf, roundConfirmOf } from "./pending";
import { type PlayOverlay, type PlayPanel } from "./play-display";
import { type EscapeStep, type PlayCommand, type PlayUi, intentCommand } from "./play-ui";
import { resultControls, shownResultPage } from "./result-controls";
import { SETTINGS_FOCUS_KEY } from "./settings-menu";
import { STICKERS_FOCUS_KEY } from "./stickers";
import { type LiveClient, type LocalIntent, type PlayIntent } from "./types";

export interface PlayShortcut {
    readonly command: PlayCommand;
    readonly focusKey: string | null;
}

export interface PlayShortcuts {
    readonly scope: string;
    readonly back: PlayShortcut | null;
    readonly escape: PlayShortcut | null;
    readonly confirm: PlayShortcut | null;
    /** What a right-click does while its setting is on. */
    readonly rightClick: PlayShortcut | null;
    /**
     * What a mouse's double-click on the table does while its setting is on: the board's own shortcut while nothing
     * shows over the board; its first click closes any popup, which holds nothing back.
     */
    readonly doubleClick: PlayShortcut | null;
}

function shortcut(command: PlayCommand, focusKey: string | null = null): PlayShortcut {
    return { command, focusKey };
}

const PANEL_CLOSE: Partial<Readonly<Record<PlayPanel["kind"], PlayCommand>>> = {
    controls: { kind: "close_controls" },
    game_info: { kind: "close_game_info" },
    leave: { kind: "cancel_leave" },
    notice_sheet: { kind: "close_notice" },
};

function panelCloseShortcut(overlay: PlayOverlay | null): PlayShortcut | null {
    const panelClose = overlay === null ? undefined : PANEL_CLOSE[overlay.panel.kind];
    return panelClose === undefined ? null : shortcut(panelClose);
}

function settingsCloseShortcut(ui: PlayUi, overlay: PlayOverlay | null): PlayShortcut | null {
    return ui.settingsOpen && overlay?.blocksBoard !== true
        ? shortcut({ kind: "close_settings" }, SETTINGS_FOCUS_KEY)
        : null;
}

/** Whether the sticker picker shows open: the player opened it, and no panel blocks the board. */
export function stickerPickerOpen(ui: PlayUi, overlay: PlayOverlay | null): boolean {
    return ui.stickersOpen && overlay?.blocksBoard !== true;
}

function stickersCloseShortcut(ui: PlayUi, overlay: PlayOverlay | null): PlayShortcut | null {
    return stickerPickerOpen(ui, overlay)
        ? shortcut({ kind: "close_stickers" }, STICKERS_FOCUS_KEY)
        : null;
}

function plateMenuCloseShortcut(ui: PlayUi, overlay: PlayOverlay | null): PlayShortcut | null {
    return ui.plateMenu !== null && overlay?.blocksBoard !== true
        ? shortcut({ kind: "close_plate_menu" }, stickerPlateFocusKey(ui.plateMenu))
        : null;
}

const CONFIRM_OPENING: PlayIntent = { type: "confirm_opening" };

/** The opening screen's OK, while it shows unblocked. */
function openingShortcut(state: LiveClient, overlay: PlayOverlay | null): PlayShortcut | null {
    if (overlay?.panel.kind !== "seating" || overlay.blocksBoard) {
        return null;
    }
    return takesIntent(state, CONFIRM_OPENING) ? shortcut(intentCommand(CONFIRM_OPENING)) : null;
}

function resultShortcut(
    state: LiveClient,
    ui: PlayUi,
    overlay: PlayOverlay | null,
): PlayShortcut | null {
    if (overlay?.panel.kind !== "result" || overlay.blocksBoard) {
        return null;
    }
    const action = resultControls(state, shownResultPage(state.table, ui))?.action ?? null;
    return action === null ? null : shortcut(action.command);
}

function passShortcut(state: LiveClient): PlayShortcut | null {
    const intent: LocalIntent = { type: "pass" };
    return takesIntent(state, intent) ? shortcut(intentCommand(intent)) : null;
}

function discardShortcut(state: LiveClient): PlayShortcut | null {
    const viewer = state.table.players.find((player) => player.seat === state.viewerSeat);
    const tileId = viewer?.drawnTileId;
    if (tileId === undefined || tileId === null) {
        return null;
    }
    const intent: LocalIntent = { tileId, type: "discard" };
    return takesIntent(state, intent) ? shortcut(intentCommand(intent)) : null;
}

/**
 * Whether the board's own keys (pass, discard, back, tile arrows) reach it under the overlay: with none, or under the
 * opening screen's seating, which leaves the turn or call beneath it playable.
 */
export function leavesBoardKeys(overlay: PlayOverlay | null): boolean {
    return overlay === null || overlay.panel.kind === "seating";
}

/** What right-click or a double-click does on the board itself: a step back, else the call's pass, else the drawn tile's discard. */
function boardShortcut(
    state: LiveClient,
    overlay: PlayOverlay | null,
    step: EscapeStep | null,
): PlayShortcut | null {
    if (!leavesBoardKeys(overlay)) {
        return null;
    }
    const back = step === null ? null : shortcut(step.command, step.focusKey);
    return back ?? passShortcut(state) ?? discardShortcut(state);
}

const DROP_KEY_PICK = shortcut({ kind: "drop_key_pick" });

function backShortcut(
    ui: PlayUi,
    overlay: PlayOverlay | null,
    step: EscapeStep | null,
): PlayShortcut | null {
    if (!leavesBoardKeys(overlay)) {
        return null;
    }
    if (ui.keyAction !== null || ui.armedTile?.by === "key") {
        return DROP_KEY_PICK;
    }
    return step === null ? null : shortcut(step.command, step.focusKey);
}

function escapePassShortcut(state: LiveClient, overlay: PlayOverlay | null): PlayShortcut | null {
    const ronOffered = decisionOf(state)?.offers.some((offer) => offer.kind === "ron") === true;
    return ronOffered || !leavesBoardKeys(overlay) ? null : passShortcut(state);
}

export function playShortcuts(
    state: LiveClient,
    ui: PlayUi,
    {
        overlay,
        step,
    }: {
        readonly overlay: PlayOverlay | null;
        readonly step: EscapeStep | null;
    },
): PlayShortcuts {
    const panelClose = panelCloseShortcut(overlay);
    const popupClose =
        settingsCloseShortcut(ui, overlay) ??
        stickersCloseShortcut(ui, overlay) ??
        plateMenuCloseShortcut(ui, overlay);
    const boardAction = boardShortcut(state, overlay, step);
    const back = panelClose ?? popupClose ?? backShortcut(ui, overlay, step);
    const escape = back ?? escapePassShortcut(state, overlay);
    const rightClick = panelClose ?? boardAction ?? popupClose;
    const doubleClick = ui.input.doubleClick && overlay === null ? boardAction : null;
    const confirm = openingShortcut(state, overlay) ?? resultShortcut(state, ui, overlay);
    const decision = decisionOf(state);
    const roundConfirm = roundConfirmOf(state);
    return {
        back,
        confirm,
        doubleClick,
        escape,
        rightClick,
        scope: JSON.stringify([
            decision?.waitId,
            decision?.status.kind === "submitted",
            roundConfirm?.kind === "owed" ? roundConfirm.waitId : roundConfirm?.kind,
            overlay?.panel.kind,
            overlay?.panel.kind === "result" ? overlay.panel.display.page : null,
            escape,
            confirm,
            rightClick,
            doubleClick,
            ui.input,
            ui.armedTile?.by === "key" ? ui.armedTile.tileId : null,
            ui.keyAction,
        ]),
    };
}
