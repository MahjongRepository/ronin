import { DEFAULT_INPUT_SETTING, type InputSetting } from "@ronin/shared/input-setting";
import { DEFAULT_STICKER_SETTING } from "@ronin/shared/sticker-setting";

import { type TileFace, type TileSpriteStatus } from "@/entities/tile";

import { type DiscardPreview, type PreviewInput, type PreviewOutcome } from "./discard-preview";
import { type HandOrder } from "./hand-order";
import { type SettingsTab } from "./settings-menu";
import { type LocalIntent } from "./types";

/**
 * What a notice tells, in the stack's order: the ongoing conditions (the connection, messages the client could not
 * read, tile faces) that stay until they recover, then the acknowledgements (the seat back, a refused
 * move) that leave on their own.
 */
export type NoticeKind =
    | "connection"
    | "unread"
    | "tile_sprite"
    | "browser_bars"
    | "reconnected"
    | "refused";

/**
 * A tile lifted for its second press: by a finger's tap or a mouse's first click, or by its key in the letter layout,
 * which only Space plays, with the decision open when the key picked it (null with none), since a tile carried into a
 * newer decision never plays on a Space too early to have seen it.
 */
export type ArmedTile =
    | { readonly by: "pointer"; readonly deal: string; readonly tileId: number }
    | {
          readonly by: "key";
          readonly deal: string;
          readonly tileId: number;
          readonly waitId: number | null;
      };

/** A decision's control the letter layout picked for Space to send, for the wait it was picked on. */
export interface KeyAction {
    readonly waitId: number;
    readonly command: PlayCommand;
}

export type WallHashCopyOutcome = "copied" | "failed";

export interface WallHashCopy {
    readonly hash: string;
    readonly outcome: WallHashCopyOutcome;
}

export interface MeldPick {
    readonly meld: "chi" | "pon" | "kan";
    readonly waitId: number;
}

/**
 * What a control of the page does: send the client an intent, turn picking riichi's discard on or off, step back
 * from it (Escape), arm a tile for a second finger tap (or none), lay the hand's row in the order a drag left it, turn
 * the hand's sorting on or off, turn the round result's panel to a page, show or hide the play switches' names, ask to leave mid-game
 * or take that back, open a notice whole in its sheet or close it, open or close the controls' help, open or close the
 * settings menu, the sticker picker or an opponent's plate's sticker control, turn the sound on or off, or reload the
 * page after a failure.
 */
export type PlayCommand =
    | { readonly kind: "intent"; readonly intent: LocalIntent }
    | ({ readonly kind: "pick_meld" } & MeldPick)
    | { readonly kind: "toggle_riichi_pick" }
    | { readonly kind: "step_back" }
    | { readonly kind: "show_result_page"; readonly page: number }
    | { readonly kind: "arm_tile"; readonly tileId: number | null }
    | { readonly kind: "key_pick_tile"; readonly tileId: number }
    | { readonly kind: "key_pick_action"; readonly command: PlayCommand }
    | { readonly kind: "drop_key_pick" }
    | { readonly kind: "hover_tile"; readonly tileId: number | null }
    | { readonly kind: "arrange_hand"; readonly tileIds: readonly number[] }
    | { readonly kind: "toggle_auto_sort" }
    | { readonly kind: "toggle_switch_names" }
    | { readonly kind: "ask_leave" }
    | { readonly kind: "cancel_leave" }
    | { readonly kind: "show_notice"; readonly notice: NoticeKind }
    | { readonly kind: "close_notice" }
    | { readonly kind: "show_controls" }
    | { readonly kind: "close_controls" }
    | { readonly kind: "show_game_info" }
    | { readonly kind: "close_game_info" }
    | { readonly kind: "show_new_rank" }
    | { readonly kind: "copy_wall_hash"; readonly hash: string }
    | { readonly kind: "toggle_settings" }
    | { readonly kind: "close_settings" }
    | { readonly kind: "select_settings_tab"; readonly tab: SettingsTab }
    | { readonly kind: "toggle_stickers" }
    | { readonly kind: "close_stickers" }
    | { readonly kind: "toggle_plate_menu"; readonly seat: number }
    | { readonly kind: "close_plate_menu" }
    | { readonly kind: "toggle_sound" }
    | { readonly kind: "toggle_animations" }
    | { readonly kind: "toggle_stickers_on" }
    | { readonly kind: "set_input"; readonly input: InputSetting }
    | { readonly kind: "reload" }
    | { readonly kind: "enter_fullscreen" }
    | { readonly kind: "leave_fullscreen" }
    | { readonly kind: "play_volume_sample" };

export type FullscreenOffer = "enter" | "leave";

/**
 * What moves the view's `ui` in one step: a page control, the client stepping on its own, the tile sprite's load
 * moving on, the browser's bars shown or collapsed over the page, or the socket's round trip measured, or forgotten
 * as a new socket opens.
 */
export type PlayUiInput =
    | PlayCommand
    | { readonly kind: "client_stepped" }
    | ({ readonly kind: "discard_preview" } & PreviewInput)
    | { readonly kind: "tile_sprite"; readonly status: TileSpriteStatus }
    | {
          readonly kind: "browser_bars";
          readonly fullscreenOffer: FullscreenOffer | null;
          readonly shown: boolean;
      }
    | { readonly kind: "landscape_refused" }
    | ({ readonly kind: "wall_hash_copy" } & WallHashCopy)
    | { readonly kind: "round_trip"; readonly roundTripMs: number | null }
    | { readonly kind: "server_stall"; readonly stalled: boolean };

export const CLIENT_STEPPED: PlayUiInput = { kind: "client_stepped" };

/** A button of the open decision: its label and the tiles that tell it from another of its kind (two chi). */
export interface PlayAction {
    readonly label: string;
    readonly tiles: readonly TileFace[];
    readonly command: PlayCommand;
    /** For a toggle, whether it is on; null for a plain button. */
    readonly pressed: boolean | null;
}

/**
 * What the view holds beside the client state: that the player is picking riichi's discard, for the decision of this wait id, so a newer decision never inherits it; the tile a first finger tap armed; the page of a round's result the player turned to, for
 * the round it names, so a newer result opens on its first page while a reconnect's copy of the same one keeps it;
 * that the player opened the play switches' names beside their letters, which stay
 * open until the player closes them; that the player asked to leave mid-game and has yet to confirm it; that the
 * settings menu is open; whether the game plays its sounds, a setting the page keeps in this browser; where the
 * tile sprite's load stands, which the page's IO owns; and whether the browser's bars take part of the screen a swipe
 * would give the table (a phone browser's box shorter than its display), which the page measures, and whether
 * full screen is there to enter or to leave; and the current socket's round trip, which its pings measure.
 */
export interface PlayUi {
    readonly meldPick: MeldPick | null;
    readonly riichiPickWaitId: number | null;
    /** The tile of this deal a tap or a key lifted, on the player's turn or before it, for a second press to play. */
    readonly armedTile: ArmedTile | null;
    /** The decision's control the letter layout picked for Space to send; never beside a tile its key picked. */
    readonly keyAction: KeyAction | null;
    readonly hoveredTileId: number | null;
    readonly resultPage: { readonly round: string; readonly page: number } | null;
    readonly switchNames: boolean;
    readonly confirmingLeave: boolean;
    /** The notice the player opened whole in its sheet, while it shows. */
    readonly noticeSheet: NoticeKind | null;
    /** The player opened the controls' help over the board from the settings menu. */
    readonly controlsHelp: boolean;
    readonly gameInfoOpen: boolean;
    readonly newRankOpen: boolean;
    readonly wallHashCopy: WallHashCopy | null;
    readonly settingsOpen: boolean;
    readonly settingsTab: SettingsTab;
    /** The sticker picker is open; it and the settings menu close each other. */
    readonly stickersOpen: boolean;
    /** The seat whose plate's sticker control the player opened, while it shows; it closes as any other popup opens. */
    readonly plateMenu: number | null;
    readonly soundOn: boolean;
    readonly animationsOn: boolean;
    /** The board shows stickers and their buttons, a setting the page keeps in this browser. */
    readonly stickersOn: boolean;
    /** The keyboard and mouse settings the page keeps in this browser. */
    readonly input: InputSetting;
    /** Whether the game's end shows what it unlocked: the lobby's setting, which no menu here changes. */
    readonly achievementsShown: boolean;
    readonly tileSprite: TileSpriteStatus;
    readonly browserBars: boolean;
    readonly canEnterLandscape: boolean;
    readonly fullscreenOffer: FullscreenOffer | null;
    /** The current socket's round trip in milliseconds; null until its first pong. */
    readonly roundTripMs: number | null;
    /** The round trip is long enough for the board to say so (`isLinkSlow`); false on a new socket. */
    readonly linkSlow: boolean;
    /** The current socket's server stopped answering its ping (`GameSocket`'s stall); false on a new socket. */
    readonly serverStalled: boolean;
    readonly discardPreview: DiscardPreview | null;
    readonly previewOutcome: PreviewOutcome;
    /** The order the player laid the hand's row in this deal; null while it sorts itself. */
    readonly handOrder: HandOrder | null;
}

export const NO_PLAY_UI: PlayUi = {
    achievementsShown: true,
    animationsOn: true,
    armedTile: null,
    browserBars: false,
    canEnterLandscape: false,
    confirmingLeave: false,
    controlsHelp: false,
    discardPreview: null,
    fullscreenOffer: null,
    gameInfoOpen: false,
    handOrder: null,
    hoveredTileId: null,
    input: DEFAULT_INPUT_SETTING,
    keyAction: null,
    linkSlow: false,
    meldPick: null,
    newRankOpen: false,
    noticeSheet: null,
    plateMenu: null,
    previewOutcome: "none",
    resultPage: null,
    riichiPickWaitId: null,
    roundTripMs: null,
    serverStalled: false,
    settingsOpen: false,
    settingsTab: "game",
    soundOn: true,
    stickersOn: DEFAULT_STICKER_SETTING.stickers,
    stickersOpen: false,
    switchNames: false,
    tileSprite: "loading",
    wallHashCopy: null,
};

export function intentCommand(intent: LocalIntent): PlayCommand {
    return { intent, kind: "intent" };
}

const RIICHI_PICK_FOCUS_KEY = "riichi-pick";

/** What Escape does while riichi's discard is picked: its command, and the key of the toggle it focuses back. */
export interface EscapeStep {
    readonly command: PlayCommand;
    readonly focusKey: string;
}

export const RIICHI_PICK_STEP_BACK: EscapeStep = {
    command: { kind: "step_back" },
    focusKey: RIICHI_PICK_FOCUS_KEY,
};

/** The key the riichi toggle renders, by its command, so Escape focuses it back; null for any other control. */
export function commandFocusKey(command: PlayCommand): string | null {
    if (command.kind === "pick_meld") {
        return command.meld;
    }
    return command.kind === "toggle_riichi_pick" ? RIICHI_PICK_FOCUS_KEY : null;
}
