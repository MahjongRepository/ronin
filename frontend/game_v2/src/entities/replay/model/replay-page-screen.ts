import {
    type InputSetting,
    type ReplayTimelineProgress,
    type SettingsTab,
    type SoundCue,
} from "@/entities/client";
import {
    type ReplayDisplay,
    type ReplayMoves,
    type ReplayPlace,
    replayDisplay,
} from "@/entities/replay/lib/replay-display";
import { type LoadedReplay, type ReplayUnshowable } from "@/entities/replay/model/read-replay";
import { type ReplayView } from "@/entities/replay/model/replay-address";
import {
    type AutoplayState,
    type ObservedResultHold,
} from "@/entities/replay/model/replay-autoplay";
import { type ShownReplayCall } from "@/entities/replay/model/replay-calls";
import { type ReplayCursor } from "@/entities/replay/model/replay-cursor";
import { type ReplayPrefs } from "@/entities/replay/model/replay-prefs";
import { type SeatPosition, type SeatSticker } from "@/entities/table";
import { type ReplayFetch } from "@/shared/api";
import { type GameMode } from "@/shared/game-mode";
import { type WheelGesture } from "@/shared/lib";
import { type GameType, type ObserveAnswer } from "@/shared/protocol";

/** The way a step button steps, which a pointer may hold to repeat. */
export type StepDirection = "next" | "prev";

/** Why the page shows no replay. */
export type ReplayFailure =
    | ReplayUnshowable
    | { readonly kind: "not_found" }
    | { readonly kind: "refused"; readonly status: number }
    | { readonly kind: "unreachable" }
    | { readonly kind: "show_failed" };

/**
 * Autoplay as the page runs it: its state, while it plays the logical time it moves on at, and how long an observed
 * game's result page holds, null for any other stop and in a saved game's replay.
 */
export interface ReplayAutoplay extends AutoplayState {
    readonly dueAt: number | null;
    readonly resultHold: ObservedResultHold | null;
}

/** A step button its pointer holds down: the way it steps, and when it repeats, null while the pointer is off it. */
export interface ReplayHold {
    readonly direction: StepDirection;
    readonly repeatAt: number | null;
}

/** Where a pointer pressed, in the window's px. */
export interface PressPoint {
    readonly clientX: number;
    readonly clientY: number;
}

/** A click whose repeats near `point` are dropped until `until`. */
export interface RepeatGuard {
    readonly point: PressPoint;
    readonly until: number;
}

export type CopySubject = "hand" | "wall";

export type WallOpener = "tools" | "dora";

/** Whether a copy went through, which the page says until `until`. */
export interface ReplayTextCopy {
    readonly subject: CopySubject;
    readonly outcome: "copied" | "failed";
    readonly until: number;
}

/**
 * The observe stream a page follows: every record received so far, the version record first, and its read so far, null
 * before the first message, which each message reads on from; the stickers the board shows, one per seat; the cursor
 * it is opened again from; whether the stream has ended or the server no longer holds the game; and when the page
 * opens it again (it was lost, or stayed silent until then), null once the stream is done.
 */
export interface ObserveStream {
    readonly content: Uint8Array;
    readonly progress: ReplayTimelineProgress | null;
    readonly delayMs: number;
    readonly shownStickers: readonly SeatSticker[];
    readonly next: number;
    readonly ended: boolean;
    readonly gone: boolean;
    readonly reopenAt: number | null;
}

/**
 * The countdown before a game's first records may be watched: its players East to North, the logical time the records
 * become available, the time left as last drawn, and when the next whole second is due to be drawn, null at zero.
 */
export interface ObserveCountdown {
    readonly players: readonly string[];
    readonly mode: GameMode;
    readonly gameType: GameType | null;
    readonly delayMs: number;
    readonly handByHand: boolean;
    readonly availableAt: number;
    readonly remainingMs: number;
    readonly redrawAt: number | null;
}

/** An observed game before it can be played: no answer yet (`countdown` null), or no playable record yet. */
export interface ObserveWaitingScreen {
    readonly kind: "observe_waiting";
    readonly stream: ObserveStream;
    readonly countdown: ObserveCountdown | null;
    /** Whether the page asks if the viewer means to leave; the board the countdown gives way to goes on asking. */
    readonly confirmingLeave: boolean;
}

/**
 * A replay's page with its replay read. Every field is drawn, so a change to it redraws the page, unless
 * `screensDrawAlike` names it among what the screen keeps but never draws.
 */
export interface LoadedReplayScreen {
    readonly kind: "loaded";
    readonly replay: LoadedReplay;
    /** The observe stream the replay grows from, null for a saved game's replay. */
    readonly observe: ObserveStream | null;
    readonly view: ReplayView;
    readonly roundListOpen: boolean;
    readonly autoplay: ReplayAutoplay;
    /** Whether the other seats' hands hide, as a seat would see the table. */
    readonly hideHands: boolean;
    /** Whether the moves and options show where their row stands over the table; beside it they always do. */
    readonly showControls: boolean;
    readonly showHints: boolean;
    readonly showRonpai: boolean;
    /** Whether the rivers mark the discards of the tile just drawn. */
    readonly showTsumogiri: boolean;
    /** Whether the tools' menu by the options is open. */
    readonly toolsOpen: boolean;
    readonly wallOpen: WallOpener | null;
    /** Whether a step on plays its move's sounds, a setting the live game shares. */
    readonly soundOn: boolean;
    /** Whether the board animates, a setting the live game shares. */
    readonly animationsOn: boolean;
    /** Whether the board shows stickers, a setting the live game shares. */
    readonly stickersOn: boolean;
    readonly input: InputSetting;
    readonly keepAutoWin: boolean;
    /** Whether the settings menu in the board's corner is open. */
    readonly settingsOpen: boolean;
    readonly settingsTab: SettingsTab;
    /** Whether the page asks if the reader means to leave, ignoring their every other input meanwhile. */
    readonly confirmingLeave: boolean;
    readonly hold: ReplayHold | null;
    /**
     * Whether the seating shows over the board, until the reader starts or moves (never by the wheel): a replay opened
     * at its start, or anywhere with the sound on, whose Start is the click the browser asks before playing a sound.
     */
    readonly seating: boolean;
    /** The step button whose press stepped already, so the click that press ends in is dropped, once. */
    readonly pressedStep: StepDirection | null;
    /** The click a result was reached, turned or left by, whose repeats must not press what it brought there. */
    readonly repeatGuard: RepeatGuard | null;
    readonly wheel: WheelGesture | null;
    /** The calls the board shows, which fade on their own time as the reader moves on. */
    readonly shownCall: ShownReplayCall | null;
    /**
     * The stop a move of one stop forward reached (a press, a click, autoplay, a held key, the wheel), kept while its
     * pages turn: a result arrived at so stages as a live game's does, one jumped to or stepped back onto shows settled.
     */
    readonly steppedStop: number | null;
    readonly textCopy: ReplayTextCopy | null;
    readonly hoveredTile: number | null;
    readonly armedTile: number | null;
}

export type ReplayScreen =
    | { readonly kind: "loading"; readonly waiting: boolean }
    | { readonly kind: "failed"; readonly failure: ReplayFailure }
    | ObserveWaitingScreen
    | { readonly kind: "observe_gone" }
    | LoadedReplayScreen;

/** Whether the page shows the leave question, over the board or an observed game's countdown. */
export function asksToLeave(screen: ReplayScreen): boolean {
    return (
        (screen.kind === "loaded" || screen.kind === "observe_waiting") && screen.confirmingLeave
    );
}

/** Whether a move of one stop forward arrived at the stop shown (`steppedStop`), so its result stages. */
export function isSteppedOnto({
    steppedStop,
    view,
}: Pick<LoadedReplayScreen, "steppedStop" | "view">): boolean {
    return steppedStop === view.cursor.stop;
}

/** The tile the pointer rests on as the board draws it: the hints' count reads it, so it is drawn only with them on. */
function drawnHover({ hoveredTile, showHints }: LoadedReplayScreen): number | null {
    return showHints ? hoveredTile : null;
}

/** Where a loaded screen stands, as `replayDisplay` maps it to its board. */
function loadedReplayPlace(screen: LoadedReplayScreen): ReplayPlace {
    const { observe, view } = screen;
    return {
        armedTile: screen.armedTile,
        cursor: view.cursor,
        hoveredTile: drawnHover(screen),
        observe,
        perspective: { bottomSeat: view.bottomSeat, reveal: screen.hideHands ? "bottom" : "all" },
        seating: screen.seating,
        showHints: screen.showHints,
        showRonpai: screen.showRonpai,
        shownCall: screen.shownCall,
        steppedOnto: isSteppedOnto(screen),
        stickers: (screen.stickersOn ? observe?.shownStickers : null) ?? [],
        wallOpen: screen.wallOpen !== null,
    };
}

/** What a loaded screen shows: its replay's board, panel and moves at the place it stands. */
export function loadedReplayDisplay(screen: LoadedReplayScreen): ReplayDisplay {
    return replayDisplay(screen.replay, loadedReplayPlace(screen));
}

/**
 * What a loaded screen keeps but never draws: the hold, the click a press drops, the click whose repeats
 * are dropped and the wheel's gesture.
 */
const UNDRAWN = { hold: null, pressedStep: null, repeatGuard: null, wheel: null } as const;

/** What autoplay keeps but never draws: its next move's time. */
const UNDRAWN_AUTOPLAY = { dueAt: null } as const;

/** What an observe stream keeps but never draws: where and when it is opened again. */
const UNDRAWN_OBSERVE = { next: null, reopenAt: null } as const;

/** Whether two objects hold the same fields, each the same value. */
function sameFields(first: object, second: object): boolean {
    const other = new Map(Object.entries(second));
    const fields = Object.entries(first);
    return (
        fields.length === other.size &&
        fields.every(([name, value]) => other.has(name) && Object.is(value, other.get(name)))
    );
}

function drawnFields(screen: LoadedReplayScreen): object {
    return {
        ...screen,
        ...UNDRAWN,
        autoplay: null,
        hoveredTile: drawnHover(screen),
        observe: null,
    };
}

/**
 * Whether two screens draw the same page: they differ in nothing but what a screen keeps and never draws, so a change
 * to those alone draws nothing.
 */
export function screensDrawAlike(shown: ReplayScreen, next: ReplayScreen): boolean {
    if (shown === next) {
        return true;
    }
    if (shown.kind !== "loaded" || next.kind !== "loaded") {
        return false;
    }
    return (
        sameFields(drawnFields(shown), drawnFields(next)) &&
        sameFields(
            { ...shown.autoplay, ...UNDRAWN_AUTOPLAY },
            { ...next.autoplay, ...UNDRAWN_AUTOPLAY },
        ) &&
        sameFields(
            { ...shown.observe, ...UNDRAWN_OBSERVE },
            { ...next.observe, ...UNDRAWN_OBSERVE },
        )
    );
}

/**
 * The key commands that act once per press however long the key is held: autoplay's switch, the next seat's view, the
 * other hands' switch and the hand opened in the hand analysis page.
 */
export type ReplayToggle = "play" | "view" | "hands" | "analyze";

/** What a key does on the page: a move, or one of the commands acting once per press. */
export type ReplayKeyCommand = keyof ReplayMoves | ReplayToggle;

/**
 * Where a fetched replay opens: the page's address, the reader's settings, the game's sound setting, and the round
 * list and autoplay asked.
 */
export interface ReplayOpening {
    readonly search: string;
    readonly prefs: ReplayPrefs;
    readonly soundOn: boolean;
    readonly animationsOn: boolean;
    readonly stickersOn: boolean;
    readonly input: InputSetting;
    readonly keepAutoWin: boolean;
    readonly roundListOpen: boolean;
    readonly autoplay: boolean;
}

/** Where an observed game opens: the reader's settings, the game's sound setting and the round list asked. */
export type ObserveOpening = Omit<ReplayOpening, "autoplay" | "search">;

/** A message of the observe stream. */
export interface ObserveAnswered {
    readonly kind: "observe_answered";
    readonly answer: ObserveAnswer;
    readonly opening: ObserveOpening;
}

/** A message of the observe stream, or its loss: `gone` where the server no longer holds the game. */
export type ObserveEvent =
    | ObserveAnswered
    | { readonly kind: "observe_lost"; readonly gone: boolean };

type LoadEvent =
    | { readonly kind: "load_started" }
    | { readonly kind: "load_waiting" }
    | { readonly kind: "load_unreachable" }
    | { readonly kind: "fetched"; readonly fetched: ReplayFetch; readonly opening: ReplayOpening }
    | { readonly kind: "observe_started" }
    | ObserveEvent
    | { readonly kind: "show_failed" };

export interface KeyInput {
    readonly kind: "key";
    readonly command: ReplayKeyCommand | null;
    readonly repeat: boolean;
}

export interface PressInput {
    readonly kind: "step_press";
    readonly direction: StepDirection;
    readonly primary: boolean;
}

/** A step button's click and press, a click on the table, a hold's pointer, the wheel and the deadline's tick. */
export type StepInput =
    | { readonly kind: "step_click"; readonly direction: StepDirection }
    | { readonly kind: "table_click"; readonly point: PressPoint }
    | PressInput
    | { readonly kind: "hold_pointer"; readonly over: boolean }
    | { readonly kind: "hold_end"; readonly cancelled: boolean }
    | { readonly kind: "wheel"; readonly deltaPx: number }
    | { readonly kind: "tick" };

/** A result's page button or its OK, with where a pointer pressed it; null for the keyboard's. */
export type ResultInput =
    | { readonly kind: "result_page"; readonly page: number; readonly point: PressPoint | null }
    | { readonly kind: "result_ok"; readonly point: PressPoint | null };

/** A move to a cursor: the controls', a key's, a result's page, its OK and a round chosen from the list. */
export type MoveInput =
    | { readonly kind: "move"; readonly cursor: ReplayCursor }
    | KeyInput
    | ResultInput
    | { readonly kind: "select_round"; readonly cursor: ReplayCursor };

/** The round list opened, closed (its own close or Escape) or dismissed (a click outside it). */
export type RoundListInput =
    | { readonly kind: "toggle_round_list" }
    | { readonly kind: "open_round_list_reason" }
    | { readonly kind: "close_round_list" }
    | { readonly kind: "dismiss_round_list" };

/** The tools' menu opened, closed (Escape) or dismissed (a click outside it), and its hints and tsumogiri switches. */
export type ToolsInput =
    | { readonly kind: "toggle_tools" }
    | { readonly kind: "close_tools" }
    | { readonly kind: "dismiss_tools" }
    | { readonly kind: "toggle_hints" }
    | { readonly kind: "toggle_ronpai" }
    | { readonly kind: "toggle_tsumogiri" };

export type WallInput =
    | { readonly kind: "toggle_wall"; readonly opener: WallOpener }
    | { readonly kind: "close_wall" }
    | { readonly kind: "dismiss_wall" }
    | { readonly kind: "copy_wall" };

/**
 * The seating's start, the options, a seat chosen to view from (its plate by board position, its row of the seating by
 * the table's seat), the page hiding, the leave question asked or taken back, and the settings
 * menu opened or closed and its sound switch.
 */
export type OptionInput =
    | { readonly kind: "start" }
    | { readonly kind: "copy_hand" }
    | { readonly kind: "analyze_hand" }
    | {
          readonly kind: "text_copy";
          readonly subject: CopySubject;
          readonly outcome: ReplayTextCopy["outcome"];
      }
    | { readonly kind: "toggle_play" }
    | { readonly kind: "view_position"; readonly position: SeatPosition }
    | { readonly kind: "view_seat"; readonly seat: number }
    | { readonly kind: "toggle_hands" }
    | { readonly kind: "toggle_controls" }
    | { readonly kind: "page_hide" }
    | { readonly kind: "ask_leave" }
    | { readonly kind: "cancel_leave" }
    | { readonly kind: "toggle_settings" }
    | { readonly kind: "close_settings" }
    | { readonly kind: "select_settings_tab"; readonly tab: SettingsTab }
    | { readonly kind: "toggle_sound" }
    | { readonly kind: "toggle_animations" }
    | { readonly kind: "toggle_stickers_on" }
    | { readonly kind: "set_input"; readonly input: InputSetting }
    | { readonly kind: "toggle_keep_auto_win" };

export interface PointInput {
    readonly kind: "hover_tile" | "tap_tile";
    readonly tileId: number | null;
}

export type LoadedInput =
    | StepInput
    | MoveInput
    | RoundListInput
    | ToolsInput
    | WallInput
    | OptionInput
    | PointInput;

export type Timed<Input> = { readonly at: number } & Input;

/** An input of the page, before its source stamps it with the clock's time. */
export type ReplayPageInput = LoadEvent | LoadedInput;

/** An input of the page, stamped with the logical time its source read from the clock. */
export type ReplayPageEvent = { readonly at: number } & ReplayPageInput;

/**
 * Where the page puts the focus after drawing: its root, the round list's current row, the list's toggle, the tools'
 * first item or their toggle, the wall panel's close, the dora, or the seating's start.
 */
export type ReplayFocusTarget =
    | "root"
    | "current_round"
    | "round_list_reason"
    | "round_list_toggle"
    | "tools"
    | "tools_toggle"
    | "wall_close"
    | "dora"
    | "start";

/** The IO a transition asks of the view, which runs it after drawing the new screen. */
export type ReplayPageEffect =
    | { readonly kind: "write_address" }
    | { readonly kind: "play_sounds"; readonly cues: readonly SoundCue[] }
    | { readonly kind: "copy_text"; readonly subject: CopySubject; readonly text: string }
    | { readonly kind: "open_url"; readonly url: string }
    | { readonly kind: "save_sound"; readonly soundOn: boolean }
    | { readonly kind: "save_animations"; readonly animationsOn: boolean }
    | { readonly kind: "save_stickers"; readonly stickersOn: boolean }
    | { readonly kind: "save_input"; readonly input: InputSetting }
    | { readonly kind: "save_keep_auto_win"; readonly keep: boolean }
    | { readonly kind: "save_prefs"; readonly prefs: ReplayPrefs }
    | { readonly kind: "focus"; readonly target: ReplayFocusTarget }
    | { readonly kind: "open_observe"; readonly from: number };

export interface ReplayPageStep {
    readonly screen: ReplayScreen;
    readonly effects: readonly ReplayPageEffect[];
}

export interface LoadedStep extends ReplayPageStep {
    readonly screen: LoadedReplayScreen;
}

export const WRITE_ADDRESS: ReplayPageEffect = { kind: "write_address" };

export function focusOn(target: ReplayFocusTarget): ReplayPageEffect {
    return { kind: "focus", target };
}

export function quiet<Screen extends ReplayScreen>(
    screen: Screen,
): { readonly screen: Screen; readonly effects: readonly ReplayPageEffect[] } {
    return { effects: [], screen };
}

export function isToggle(command: ReplayKeyCommand): command is ReplayToggle {
    return command === "play" || command === "view" || command === "hands" || command === "analyze";
}
