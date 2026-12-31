import { assertNever } from "@/shared/lib";

import { boardNotices } from "./board-notices";
import { armedTileId, pickedMeld, pickingRiichi } from "./decision-controls";
import { stepDiscardPreview } from "./discard-preview";
import { arrangedHandOrder, dealOf, settledHandOrder, toggledAutoSort } from "./hand-order";
import { decisionOf } from "./pending";
import {
    type ArmedTile,
    type KeyAction,
    type PlayCommand,
    type PlayUi,
    type PlayUiInput,
} from "./play-ui";
import { resultRound } from "./result-controls";
import { isLinkSlow } from "./round-trip";
import { stepSettingsMenu } from "./settings-menu";
import { takesSticker } from "./stickers";
import { type LiveClient, type LocalIntent } from "./types";

/**
 * Whether a tile its key picked drops: under an open call, whose keys pick its controls, or into a newer decision that
 * offers a tsumo, which a Space pressed out of habit must never throw away.
 */
function dropsKeyTile(state: LiveClient, armed: ArmedTile): boolean {
    const decision = decisionOf(state);
    if (armed.by !== "key" || decision === null || decision.status.kind === "submitted") {
        return false;
    }
    if (decision.kind === "call") {
        return true;
    }
    return (
        decision.waitId !== armed.waitId && decision.offers.some((offer) => offer.kind === "tsumo")
    );
}

function settledArmedTile(state: LiveClient, ui: PlayUi): ArmedTile | null {
    const armed = ui.armedTile;
    return armed === null || armedTileId(state, ui) === null || dropsKeyTile(state, armed)
        ? null
        : armed;
}

/** A control the letter layout picked, while its decision stays open to an answer. */
function settledKeyAction(state: LiveClient, action: KeyAction | null): KeyAction | null {
    const decision = decisionOf(state);
    return action !== null &&
        decision?.waitId === action.waitId &&
        decision.status.kind !== "submitted"
        ? action
        : null;
}

/**
 * The view's `ui` once the client state moved on: a sheet with no notice left closes, so it never reopens, the
 * sticker picker closes once the seat may send none, a plate's sticker control once stickers are off, an armed tile
 * drops once it is played, held back or its round ends (`armedTileId`), or as its key's pick (`dropsKeyTile`), a
 * control a key picked drops with its decision, and the hand's order follows the row (`settledHandOrder`).
 */
function settledPlayUi(state: LiveClient, ui: PlayUi): PlayUi {
    const meldPick = pickedMeld(state, ui);
    const handOrder = settledHandOrder(state, ui.handOrder, ui.discardPreview);
    const noticeSheet =
        ui.noticeSheet !== null && boardNotices(state, ui).length === 0 ? null : ui.noticeSheet;
    const stickersOpen = ui.stickersOpen && takesSticker(state);
    const plateMenu = ui.stickersOn ? ui.plateMenu : null;
    const armedTile = settledArmedTile(state, ui);
    const keyAction = settledKeyAction(state, ui.keyAction);
    return meldPick === ui.meldPick &&
        noticeSheet === ui.noticeSheet &&
        stickersOpen === ui.stickersOpen &&
        plateMenu === ui.plateMenu &&
        armedTile === ui.armedTile &&
        keyAction === ui.keyAction &&
        handOrder === ui.handOrder
        ? ui
        : {
              ...ui,
              armedTile,
              handOrder,
              keyAction,
              meldPick,
              noticeSheet,
              plateMenu,
              stickersOpen,
          };
}

/** Whether the open decision was answered, so its steps stay as they were while the server answers. */
function answeredDecision(state: LiveClient): boolean {
    return decisionOf(state)?.status.kind === "submitted";
}

/** Picking riichi's discard turned on (for the open decision) or off. */
function toggledRiichiPick(state: LiveClient, ui: PlayUi): PlayUi {
    if (answeredDecision(state)) {
        return ui;
    }
    const waitId = decisionOf(state)?.waitId ?? null;
    const riichiPickWaitId = pickingRiichi(state, ui) ? null : waitId;
    return { ...withoutKeyPick(ui), riichiPickWaitId };
}

/** The view's `ui` after one of the open decision's steps: an armed tile, the riichi toggle, a step back. */
function steppedDecision(
    state: LiveClient,
    ui: PlayUi,
    command: Extract<
        PlayCommand,
        { kind: "arm_tile" | "hover_tile" | "toggle_riichi_pick" | "step_back" }
    >,
): PlayUi {
    if (command.kind === "arm_tile") {
        return armedTileUi(state, ui, command.tileId);
    }
    if (command.kind === "hover_tile") {
        return { ...ui, hoveredTileId: command.tileId };
    }
    if (command.kind === "toggle_riichi_pick") {
        return toggledRiichiPick(state, ui);
    }
    return steppedBack(state, ui);
}

type PageControlCommand = Extract<
    PlayCommand,
    {
        kind:
            | "ask_leave"
            | "cancel_leave"
            | "show_notice"
            | "close_notice"
            | "show_controls"
            | "close_controls"
            | "show_game_info"
            | "close_game_info"
            | "toggle_settings"
            | "close_settings"
            | "select_settings_tab"
            | "toggle_stickers"
            | "close_stickers"
            | "toggle_plate_menu"
            | "close_plate_menu"
            | "toggle_sound"
            | "toggle_animations"
            | "toggle_stickers_on";
    }
>;

/**
 * The sticker picker or a plate's sticker control opened or closed, either opening closing the other and the settings
 * menu.
 */
function stickerPopupsUi(
    ui: PlayUi,
    command: Extract<
        PlayCommand,
        { kind: "toggle_stickers" | "close_stickers" | "toggle_plate_menu" | "close_plate_menu" }
    >,
): PlayUi {
    switch (command.kind) {
        case "toggle_plate_menu": {
            const plateMenu = ui.plateMenu === command.seat ? null : command.seat;
            return { ...ui, plateMenu, settingsOpen: false, stickersOpen: false };
        }
        case "close_plate_menu": {
            return { ...ui, plateMenu: null };
        }
        default: {
            const stickersOpen = command.kind === "toggle_stickers" && !ui.stickersOpen;
            return {
                ...ui,
                plateMenu: stickersOpen ? null : ui.plateMenu,
                settingsOpen: ui.settingsOpen && !stickersOpen,
                stickersOpen,
            };
        }
    }
}

/**
 * The page's own controls: the leave question asked or taken back, a notice opened whole in its sheet or the sheet
 * closed, the controls' help opened or closed, any of which closes the settings menu, the sticker picker and a plate's
 * sticker control; the settings menu, the sticker picker or a plate's sticker control opened or closed, any opening
 * closing the others; the sound, animations or stickers turned on or off.
 */
function pageControlsUi(ui: PlayUi, command: PageControlCommand): PlayUi {
    switch (command.kind) {
        case "toggle_stickers":
        case "close_stickers":
        case "toggle_plate_menu":
        case "close_plate_menu": {
            return stickerPopupsUi(ui, command);
        }
        case "ask_leave":
        case "cancel_leave": {
            return {
                ...ui,
                confirmingLeave: command.kind === "ask_leave",
                plateMenu: null,
                settingsOpen: false,
                stickersOpen: false,
            };
        }
        case "show_notice":
        case "close_notice": {
            const noticeSheet = command.kind === "show_notice" ? command.notice : null;
            return {
                ...ui,
                noticeSheet,
                plateMenu: null,
                settingsOpen: false,
                stickersOpen: false,
            };
        }
        case "show_controls":
        case "close_controls": {
            return {
                ...ui,
                controlsHelp: command.kind === "show_controls",
                plateMenu: null,
                settingsOpen: false,
                stickersOpen: false,
            };
        }
        case "show_game_info":
        case "close_game_info": {
            return {
                ...ui,
                gameInfoOpen: command.kind === "show_game_info",
                plateMenu: null,
                settingsOpen: false,
                stickersOpen: false,
                wallHashCopy: null,
            };
        }
        default: {
            const { menu } = stepSettingsMenu(
                {
                    animationsOn: ui.animationsOn,
                    open: ui.settingsOpen,
                    soundOn: ui.soundOn,
                    stickersOn: ui.stickersOn,
                    tab: ui.settingsTab,
                },
                command,
            );
            return {
                ...ui,
                animationsOn: menu.animationsOn,
                plateMenu: menu.open ? null : ui.plateMenu,
                settingsOpen: menu.open,
                settingsTab: menu.tab,
                soundOn: menu.soundOn,
                stickersOn: menu.stickersOn,
                stickersOpen: ui.stickersOpen && !menu.open,
            };
        }
    }
}

/** One step back: the riichi pick off, and any control or tile a key picked put down. */
function steppedBack(state: LiveClient, ui: PlayUi): PlayUi {
    if (answeredDecision(state)) {
        return ui;
    }
    return { ...withoutKeyPick(ui), meldPick: null, riichiPickWaitId: null };
}

/** The letter layout's pick put down: the control, or the tile, its key picked; a tap's lift stays. */
function withoutKeyPick(ui: PlayUi): PlayUi {
    const armedTile = ui.armedTile?.by === "key" ? null : ui.armedTile;
    return armedTile === ui.armedTile && ui.keyAction === null
        ? ui
        : { ...ui, armedTile, keyAction: null };
}

/**
 * A key's pick in place of any other: a tile of the hand, lifted with the decision open now, or a control of the open
 * decision; picking the tile already picked keeps it, so a repeated key never plays it.
 */
function keyPickedUi(
    state: LiveClient,
    ui: PlayUi,
    command: Extract<PlayCommand, { kind: "key_pick_tile" | "key_pick_action" }>,
): PlayUi {
    const decision = decisionOf(state);
    const openWaitId =
        decision === null || decision.status.kind === "submitted" ? null : decision.waitId;
    if (command.kind === "key_pick_action") {
        return openWaitId === null
            ? ui
            : {
                  ...ui,
                  armedTile: null,
                  keyAction: { command: command.command, waitId: openWaitId },
              };
    }
    const { armedTile } = ui;
    if (armedTile?.by === "key" && armedTile.tileId === command.tileId) {
        return { ...ui, keyAction: null };
    }
    const deal = dealOf(state.table);
    return {
        ...ui,
        armedTile: { by: "key", deal, tileId: command.tileId, waitId: openWaitId },
        keyAction: null,
    };
}

function uiAfterIntent(ui: PlayUi, intent: LocalIntent): PlayUi {
    if (intent.type === "send_sticker") {
        return { ...ui, stickersOpen: false };
    }
    if (intent.type === "toggle_sticker_mute" || intent.type === "start_decision_step") {
        return ui;
    }
    return { ...ui, armedTile: null, keyAction: null };
}

/** A tile armed for a second finger tap in place of any other; none, or the armed one again, puts it down. */
function armedTileUi(state: LiveClient, ui: PlayUi, tileId: number | null): PlayUi {
    const arms = tileId !== null && tileId !== armedTileId(state, ui);
    return {
        ...ui,
        armedTile: arms ? { by: "pointer", deal: dealOf(state.table), tileId } : null,
        keyAction: null,
    };
}

/**
 * The view's `ui` after a command, before it settles: picking riichi's discard turns on or off for the open
 * decision, and an answered decision keeps it as it was; stepping back turns the riichi pick off; the result's panel turns to a page of the result showing;
 * the play switches' names show or hide; a notice opens whole in its sheet, or the sheet closes;
 * the settings menu or the sticker picker opens or closes, the settings menu closing as the leave question or a notice's
 * sheet opens; a sent sticker closes its picker; the sound turns on or off; the hand's row takes the order a drag left
 * it in, dropping a finger's lift so the next tap only lifts again, or its sorting turns on or off.
 */
function commandedPlayUi(state: LiveClient, ui: PlayUi, command: PlayCommand): PlayUi {
    switch (command.kind) {
        case "set_input": {
            return { ...ui, input: command.input };
        }
        case "intent":
        case "enter_fullscreen":
        case "leave_fullscreen":
        case "play_volume_sample":
        case "copy_wall_hash":
        case "reload": {
            return command.kind === "intent" ? uiAfterIntent(ui, command.intent) : ui;
        }
        case "ask_leave":
        case "cancel_leave":
        case "show_notice":
        case "close_notice":
        case "show_controls":
        case "close_controls":
        case "show_game_info":
        case "close_game_info":
        case "toggle_settings":
        case "close_settings":
        case "select_settings_tab":
        case "toggle_stickers":
        case "close_stickers":
        case "toggle_plate_menu":
        case "close_plate_menu":
        case "toggle_sound":
        case "toggle_animations":
        case "toggle_stickers_on": {
            return pageControlsUi(ui, command);
        }
        case "pick_meld": {
            return {
                ...ui,
                armedTile: null,
                keyAction: null,
                meldPick: { meld: command.meld, waitId: command.waitId },
                riichiPickWaitId: null,
            };
        }
        case "arm_tile":
        case "hover_tile":
        case "toggle_riichi_pick":
        case "step_back": {
            return steppedDecision(state, ui, command);
        }
        case "key_pick_tile":
        case "key_pick_action": {
            return keyPickedUi(state, ui, command);
        }
        case "drop_key_pick": {
            return withoutKeyPick(ui);
        }
        case "show_result_page": {
            const round = resultRound(state.table);
            return { ...ui, resultPage: round === null ? null : { page: command.page, round } };
        }
        case "show_new_rank": {
            return {
                ...ui,
                newRankOpen: true,
                plateMenu: null,
                settingsOpen: false,
                stickersOpen: false,
            };
        }
        case "toggle_switch_names": {
            return { ...ui, switchNames: !ui.switchNames };
        }
        case "arrange_hand": {
            return { ...ui, armedTile: null, handOrder: arrangedHandOrder(state, command.tileIds) };
        }
        case "toggle_auto_sort": {
            return { ...ui, handOrder: toggledAutoSort(state, ui.handOrder, ui.discardPreview) };
        }
        default: {
            return assertNever(command);
        }
    }
}

/**
 * The view's `ui` after one step of the page, settled on the client state that step left (`state`): a page control
 * (an intent once the dispatcher stepped it), the client stepping on its own (a message, a tick, a failure), or the
 * page's IO reporting (the tile sprite's load, the browser's bars, the socket's round trip). Every driver calls it after each step, so the board it draws is a function of the
 * client state and this `ui` alone.
 */
export function stepPlayUi(state: LiveClient, ui: PlayUi, input: PlayUiInput): PlayUi {
    switch (input.kind) {
        case "client_stepped": {
            return settledPlayUi(state, ui);
        }
        case "discard_preview": {
            const { outcome, preview } = stepDiscardPreview(state, ui.discardPreview, input);
            return settledPlayUi(state, {
                ...ui,
                discardPreview: preview,
                previewOutcome: outcome,
            });
        }
        case "tile_sprite": {
            return settledPlayUi(state, { ...ui, tileSprite: input.status });
        }
        case "browser_bars": {
            const { fullscreenOffer, shown } = input;
            return settledPlayUi(state, { ...ui, browserBars: shown, fullscreenOffer });
        }
        case "landscape_refused": {
            return settledPlayUi(state, { ...ui, canEnterLandscape: false });
        }
        case "wall_hash_copy": {
            const { hash, outcome } = input;
            return ui.gameInfoOpen ? { ...ui, wallHashCopy: { hash, outcome } } : ui;
        }
        case "round_trip": {
            const { roundTripMs } = input;
            const linkSlow = isLinkSlow(roundTripMs, ui.linkSlow);
            return settledPlayUi(state, { ...ui, linkSlow, roundTripMs });
        }
        case "server_stall": {
            return settledPlayUi(state, { ...ui, serverStalled: input.stalled });
        }
        default: {
            return settledPlayUi(state, commandedPlayUi(state, ui, input));
        }
    }
}
