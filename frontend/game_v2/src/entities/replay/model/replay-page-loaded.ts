import { type InputSetting, type SettingsMenuCommand, stepSettingsMenu } from "@/entities/client";
import { type ReplayMoves } from "@/entities/replay/lib/replay-display";
import { handNotation } from "@/entities/replay/model/hand-notation";
import { moveOf, stopAt, tableAt } from "@/entities/replay/model/navigation-index";
import { type ReplayCursor } from "@/entities/replay/model/replay-cursor";
import {
    NO_POINTED_TILE,
    atPauseStop,
    moveTo,
    movesOf,
    onResultInput,
    paused,
    stepInput,
    togglePlay,
    unheld,
    withoutPressedStep,
} from "@/entities/replay/model/replay-page-playback";
import {
    type KeyInput,
    type LoadedInput,
    type LoadedReplayScreen,
    type LoadedStep,
    type MoveInput,
    type OptionInput,
    type PointInput,
    type ReplayPageEffect,
    type ReplayScreen,
    type ReplayToggle,
    type RoundListInput,
    type StepDirection,
    type Timed,
    type ToolsInput,
    WRITE_ADDRESS,
    type WallInput,
    focusOn,
    isToggle,
    loadedReplayDisplay,
    quiet,
} from "@/entities/replay/model/replay-page-screen";
import { type PlayerState, type TableState, seatAtPosition } from "@/entities/table";
import { type TileFace, tile136toString } from "@/entities/tile";
import { handAnalysisPageUrl } from "@/shared/config";
import { assertNever } from "@/shared/lib";

/** How long the page says a copy went through, or did not. */
export const COPY_NOTICE_MS = 2000;

function isStep(command: keyof ReplayMoves): command is StepDirection {
    return command === "next" || command === "prev";
}

function savingPrefs(screen: LoadedReplayScreen): LoadedStep {
    const { hideHands, showControls, showHints, showRonpai, showTsumogiri } = screen;
    const prefs = { hideHands, showControls, showHints, showRonpai, showTsumogiri };
    return { effects: [{ kind: "save_prefs", prefs }], screen };
}

function switchView(screen: LoadedReplayScreen, bottomSeat: number): LoadedStep {
    if (bottomSeat === screen.view.bottomSeat) {
        return quiet(screen);
    }
    return {
        effects: [WRITE_ADDRESS],
        screen: { ...screen, ...NO_POINTED_TILE, view: { ...screen.view, bottomSeat } },
    };
}

function toggleHands(screen: LoadedReplayScreen): LoadedStep {
    return savingPrefs({ ...screen, hideHands: !screen.hideHands });
}

/**
 * The moves and options shown, or hidden with the round list, the tools' menu and the wall's panel. A step button held
 * as it hides gives up its pointer, so the hold and the click its press would end in go here.
 */
function toggleControls(screen: LoadedReplayScreen): LoadedStep {
    return savingPrefs({
        ...withoutPressedStep(unheld(screen)),
        roundListOpen: false,
        showControls: !screen.showControls,
        toolsOpen: false,
        wallOpen: null,
    });
}

function runToggle(screen: LoadedReplayScreen, toggle: ReplayToggle, at: number): LoadedStep {
    switch (toggle) {
        case "play": {
            return togglePlay(screen, at);
        }
        case "view": {
            return switchView(screen, (screen.view.bottomSeat + 1) % screen.replay.seatCount);
        }
        case "hands": {
            return toggleHands(screen);
        }
        case "analyze": {
            return sendHand(screen, "analyze_hand");
        }
        default: {
            return assertNever(toggle);
        }
    }
}

/** A key the page takes: a switch acts once per press; a held move's repeats pause where a result shows. */
function onKey(screen: LoadedReplayScreen, { at, command, repeat }: Timed<KeyInput>): LoadedStep {
    const cleared = withoutPressedStep(screen);
    if (command === null) {
        return quiet(cleared);
    }
    if (isToggle(command)) {
        return repeat ? quiet(cleared) : runToggle(cleared, command, at);
    }
    if (repeat && atPauseStop(cleared)) {
        return quiet(cleared);
    }
    const target = movesOf(cleared)[command];
    return target === null
        ? quiet(cleared)
        : moveTo(cleared, { announce: !repeat && isStep(command), at, to: target });
}

function closeRoundList(screen: LoadedReplayScreen): LoadedStep {
    const closed = screen.roundListOpen ? { ...screen, roundListOpen: false } : screen;
    return { effects: [focusOn("round_list_toggle")], screen: closed };
}

/**
 * The round list opened, the tools' menu and the wall's panel closed, with the focus on the current round's row (on why
 * the replay is not the whole game where the status's note opened it), or closed with it back on the toggle.
 */
function toggleRoundList(
    screen: LoadedReplayScreen,
    focus: "current_round" | "round_list_reason" = "current_round",
): LoadedStep {
    if (screen.roundListOpen) {
        return closeRoundList(screen);
    }
    return {
        effects: [focusOn(focus)],
        screen: { ...screen, roundListOpen: true, toolsOpen: false, wallOpen: null },
    };
}

function closeTools(screen: LoadedReplayScreen): LoadedStep {
    const closed = screen.toolsOpen ? { ...screen, toolsOpen: false } : screen;
    return { effects: [focusOn("tools_toggle")], screen: closed };
}

/**
 * The tools' menu opened, the round list and the wall's panel closed, with the focus on its first item, or closed with
 * it back on the toggle.
 */
function toggleTools(screen: LoadedReplayScreen): LoadedStep {
    if (screen.toolsOpen) {
        return closeTools(screen);
    }
    return {
        effects: [focusOn("tools")],
        screen: { ...screen, roundListOpen: false, toolsOpen: true, wallOpen: null },
    };
}

function closeWall(screen: LoadedReplayScreen): LoadedStep {
    return {
        effects: [focusOn(screen.wallOpen === "dora" ? "dora" : "tools_toggle")],
        screen: { ...screen, wallOpen: null },
    };
}

function copyWall(screen: LoadedReplayScreen): LoadedStep {
    const { wall } = loadedReplayDisplay(screen);
    return wall === null
        ? quiet(screen)
        : {
              effects: [{ kind: "copy_text", subject: "wall", text: `${wall.code}${wall.salt}` }],
              screen,
          };
}

function stepWall(screen: LoadedReplayScreen, event: WallInput): LoadedStep {
    switch (event.kind) {
        case "toggle_wall": {
            return screen.wallOpen === null
                ? {
                      effects: [focusOn("wall_close")],
                      screen: {
                          ...screen,
                          roundListOpen: false,
                          toolsOpen: false,
                          wallOpen: event.opener,
                      },
                  }
                : closeWall(screen);
        }
        case "close_wall": {
            return closeWall(screen);
        }
        case "dismiss_wall": {
            return quiet(screen.wallOpen === null ? screen : { ...screen, wallOpen: null });
        }
        case "copy_wall": {
            return copyWall(screen);
        }
        default: {
            return assertNever(event);
        }
    }
}

function stepTools(screen: LoadedReplayScreen, event: ToolsInput): LoadedStep {
    switch (event.kind) {
        case "toggle_tools": {
            return toggleTools(screen);
        }
        case "close_tools": {
            return closeTools(screen);
        }
        case "dismiss_tools": {
            return quiet(screen.toolsOpen ? { ...screen, toolsOpen: false } : screen);
        }
        case "toggle_hints": {
            return savingPrefs({ ...screen, showHints: !screen.showHints });
        }
        case "toggle_ronpai": {
            return savingPrefs({ ...screen, showRonpai: !screen.showRonpai });
        }
        case "toggle_tsumogiri": {
            return savingPrefs({ ...screen, showTsumogiri: !screen.showTsumogiri });
        }
        default: {
            return assertNever(event);
        }
    }
}

/** A round chosen from the list: the move, then the list closed with the focus back on its toggle. */
function selectRound(screen: LoadedReplayScreen, cursor: ReplayCursor, at: number): LoadedStep {
    const moved = moveTo(screen, { announce: false, at, to: cursor });
    const closed = closeRoundList(moved.screen);
    return { effects: [...moved.effects, ...closed.effects], screen: closed.screen };
}

/**
 * The closed hand of the seat at the bottom, at the stop shown, as `handNotation` writes it; null under the seating or
 * for a seat holding no tile.
 */
function shownHandNotation(screen: LoadedReplayScreen): string | null {
    const shown = shownPlayer(screen);
    return shown === null ? null : handNotation(shown.player, shown.table.hasAkadora);
}

function shownHandAnalysisUrl(screen: LoadedReplayScreen, notation: string): string {
    return handAnalysisPageUrl({
        discard: shownHandDiscard(screen),
        mode: screen.replay.startTable.mode,
        notation,
    });
}

function shownPlayer({
    replay,
    seating,
    view,
}: LoadedReplayScreen): { readonly player: PlayerState; readonly table: TableState } | null {
    if (seating) {
        return null;
    }
    const { stateIndex } = stopAt(replay.navigation, view.cursor.stop);
    const table = tableAt(replay.tables, stateIndex);
    const player = table.players.find(({ seat }) => seat === view.bottomSeat);
    return player === undefined || player.tiles.length === 0 ? null : { player, table };
}

function shownHandDiscard(screen: LoadedReplayScreen): TileFace | null {
    const shown = shownPlayer(screen);
    const { navigation, events } = screen.replay;
    const next = navigation.stops.at(screen.view.cursor.stop + 1);
    if (shown === null || shown.player.tiles.length % 3 !== 2 || next === undefined) {
        return null;
    }
    const event = moveOf(events, next);
    return event.type === "discard" && event.seat === screen.view.bottomSeat
        ? tile136toString(event.tileId, shown.table.hasAkadora)
        : null;
}

/** Whether the screen shows a hand to copy or to analyse: none under the seating. */
export function showsHand(screen: ReplayScreen): boolean {
    return screen.kind === "loaded" && shownHandNotation(screen) !== null;
}

/**
 * The hand shown sent out: put on the clipboard or opened in the hand analysis page. Sent from the tools' menu, the menu
 * closes with the focus on its toggle.
 */
function sendHand(screen: LoadedReplayScreen, kind: "copy_hand" | "analyze_hand"): LoadedStep {
    const notation = shownHandNotation(screen);
    if (notation === null) {
        return quiet(screen);
    }
    const sent: ReplayPageEffect =
        kind === "copy_hand"
            ? { kind: "copy_text", subject: "hand", text: notation }
            : { kind: "open_url", url: shownHandAnalysisUrl(screen, notation) };
    return screen.toolsOpen
        ? { effects: [sent, focusOn("tools_toggle")], screen: { ...screen, toolsOpen: false } }
        : { effects: [sent], screen };
}

/** The seating's start: the board shown, the focus on the root, where the keys step on from it. */
function start(screen: LoadedReplayScreen): LoadedStep {
    return screen.seating
        ? { effects: [focusOn("root")], screen: { ...screen, seating: false } }
        : quiet(screen);
}

function stepMove(screen: LoadedReplayScreen, event: Timed<MoveInput>): LoadedStep {
    switch (event.kind) {
        case "move": {
            return moveTo(screen, { announce: false, at: event.at, to: event.cursor });
        }
        case "key": {
            return onKey(screen, event);
        }
        case "result_ok":
        case "result_page": {
            return onResultInput(screen, event);
        }
        case "select_round": {
            return selectRound(screen, event.cursor, event.at);
        }
        default: {
            return assertNever(event);
        }
    }
}

function stepRoundList(screen: LoadedReplayScreen, event: Timed<RoundListInput>): LoadedStep {
    switch (event.kind) {
        case "toggle_round_list": {
            return toggleRoundList(screen);
        }
        case "open_round_list_reason": {
            return toggleRoundList(screen, "round_list_reason");
        }
        case "close_round_list": {
            return closeRoundList(screen);
        }
        case "dismiss_round_list": {
            return quiet(screen.roundListOpen ? { ...screen, roundListOpen: false } : screen);
        }
        default: {
            return assertNever(event);
        }
    }
}

function withInput(screen: LoadedReplayScreen, input: InputSetting): LoadedStep {
    return { effects: [{ input, kind: "save_input" }], screen: { ...screen, input } };
}

/** The settings menu opened or closed, or one of its switches turned, which the view keeps in this browser. */
function stepSettings(screen: LoadedReplayScreen, command: SettingsMenuCommand): LoadedStep {
    const { menu, saved } = stepSettingsMenu(
        {
            animationsOn: screen.animationsOn,
            open: screen.settingsOpen,
            soundOn: screen.soundOn,
            stickersOn: screen.stickersOn,
            tab: screen.settingsTab,
        },
        command,
    );
    if (saved === "sound") {
        return {
            effects: [{ kind: "save_sound", soundOn: menu.soundOn }],
            screen: { ...screen, soundOn: menu.soundOn },
        };
    }
    if (saved === "animations") {
        return {
            effects: [{ animationsOn: menu.animationsOn, kind: "save_animations" }],
            screen: { ...screen, animationsOn: menu.animationsOn },
        };
    }
    if (saved === "stickers") {
        return {
            effects: [{ kind: "save_stickers", stickersOn: menu.stickersOn }],
            screen: { ...screen, stickersOn: menu.stickersOn },
        };
    }
    return quiet(
        menu.open === screen.settingsOpen && menu.tab === screen.settingsTab
            ? screen
            : { ...screen, settingsOpen: menu.open, settingsTab: menu.tab },
    );
}

/**
 * Inputs that leave the settings menu as it is: its own, the deadline's, the clipboard's answer, the page hiding and a
 * click anywhere.
 */
const KEEPS_SETTINGS: ReadonlySet<LoadedInput["kind"]> = new Set([
    "toggle_settings",
    "close_settings",
    "select_settings_tab",
    "toggle_sound",
    "toggle_animations",
    "toggle_stickers_on",
    "set_input",
    "toggle_keep_auto_win",
    "tick",
    "text_copy",
    "page_hide",
    "dismiss_round_list",
    "dismiss_tools",
    "dismiss_wall",
    "hover_tile",
    "tap_tile",
]);

/** Whether the input is the reader's own, a key the page takes included, which closes the settings menu. */
function actsOnPage(event: LoadedInput): boolean {
    return event.kind === "key" ? event.command !== null : !KEEPS_SETTINGS.has(event.kind);
}

function settingsClosed(step: LoadedStep): LoadedStep {
    return step.screen.settingsOpen
        ? { ...step, screen: { ...step.screen, settingsOpen: false } }
        : step;
}

function stepOption(screen: LoadedReplayScreen, event: Timed<OptionInput>): LoadedStep {
    switch (event.kind) {
        case "start": {
            return start(screen);
        }
        case "copy_hand":
        case "analyze_hand": {
            return sendHand(screen, event.kind);
        }
        case "text_copy": {
            return quiet({
                ...screen,
                textCopy: {
                    outcome: event.outcome,
                    subject: event.subject,
                    until: event.at + COPY_NOTICE_MS,
                },
            });
        }
        case "toggle_play": {
            return togglePlay(screen, event.at);
        }
        case "view_position": {
            const { replay, view } = screen;
            return switchView(
                screen,
                seatAtPosition(replay.startTable, view.bottomSeat, event.position),
            );
        }
        case "view_seat": {
            return switchView(screen, event.seat);
        }
        case "toggle_hands": {
            return toggleHands(screen);
        }
        case "toggle_controls": {
            return toggleControls(screen);
        }
        case "page_hide": {
            return quiet(screen.observe === null ? paused(unheld(screen)) : unheld(screen));
        }
        case "ask_leave": {
            return quiet({ ...unheld(screen), confirmingLeave: true });
        }
        case "cancel_leave": {
            return {
                effects: [focusOn(screen.seating ? "start" : "root")],
                screen: { ...screen, confirmingLeave: false, steppedStop: null },
            };
        }
        case "set_input": {
            return withInput(screen, event.input);
        }
        case "toggle_keep_auto_win": {
            const keep = !screen.keepAutoWin;
            return {
                effects: [{ keep, kind: "save_keep_auto_win" }],
                screen: { ...screen, keepAutoWin: keep },
            };
        }
        default: {
            return stepSettings(screen, event);
        }
    }
}

function stepPointedTile(screen: LoadedReplayScreen, { kind, tileId }: PointInput): LoadedStep {
    return quiet(
        kind === "hover_tile"
            ? { ...screen, hoveredTile: tileId }
            : { ...screen, armedTile: tileId === screen.armedTile ? null : tileId },
    );
}

/**
 * One input of a loaded replay; the reader's own input closes the settings menu, as live's page controls do, and does
 * nothing while the leave question waits for its answer.
 */
export function stepLoaded(screen: LoadedReplayScreen, event: Timed<LoadedInput>): LoadedStep {
    const acts = actsOnPage(event);
    if (screen.confirmingLeave && acts && event.kind !== "cancel_leave") {
        return quiet(screen);
    }
    const stepped = stepLoadedInput(screen, event);
    return acts ? settingsClosed(stepped) : stepped;
}

function stepLoadedInput(screen: LoadedReplayScreen, event: Timed<LoadedInput>): LoadedStep {
    switch (event.kind) {
        case "step_click":
        case "table_click":
        case "step_press":
        case "hold_pointer":
        case "hold_end":
        case "wheel":
        case "tick": {
            return stepInput(screen, event);
        }
        case "move":
        case "key":
        case "result_ok":
        case "result_page":
        case "select_round": {
            return stepMove(screen, event);
        }
        case "toggle_round_list":
        case "open_round_list_reason":
        case "close_round_list":
        case "dismiss_round_list": {
            return stepRoundList(screen, event);
        }
        case "toggle_tools":
        case "close_tools":
        case "dismiss_tools":
        case "toggle_hints":
        case "toggle_ronpai":
        case "toggle_tsumogiri": {
            return stepTools(screen, event);
        }
        case "toggle_wall":
        case "close_wall":
        case "dismiss_wall":
        case "copy_wall": {
            return stepWall(screen, event);
        }
        case "hover_tile":
        case "tap_tile": {
            return stepPointedTile(screen, event);
        }
        default: {
            return stepOption(screen, event);
        }
    }
}
