import { type CharacterName, characterName } from "@ronin/shared/characters";
import { type InputSetting } from "@ronin/shared/input-setting";

import { type SessionStatusDisplay, hasEnded } from "@/entities/session";
import {
    type BoardCallouts,
    type BoardDisplayState,
    type BoardMotionCue,
    type BoardMotionPreview,
    type BoardPlayerDisplay,
    type BoardStickerMute,
    type BoardStickers,
    type BoardWaits,
    type GameEndAchievement,
    type GameEndRankDisplay,
    type GameRulesDisplay,
    type NewRankDisplay,
    type PanelFade,
    type RankedStakesDisplay,
    type ResultPresentation,
    type SeatPosition,
    type StickerFace,
    type TablePanel,
    type TableState,
    type TileCounts,
    atPosition,
    boardCallouts,
    boardStickers,
    characterStickerFaces,
    copiesLeft,
    gameEndRankDisplay,
    gameRulesDisplay,
    handAfterDiscard,
    isViewerFuriten,
    newRankDisplay,
    panelFade,
    rankedGameTypeToPlayAgain,
    rankedStakesDisplay,
    seatPosition,
    seenTiles,
    settledWaits,
    tablePanel,
    tableSeatingPanel,
    tableStateToDisplayState,
    tableUnpaidUnderResult,
} from "@/entities/table";
import { type HandTile, type TileAction, kindFace } from "@/entities/tile";
import { type MessageKey, t } from "@/shared/i18n";
import { CALL_TYPE, tileType } from "@/shared/protocol";

import {
    type NoticeSheetDisplay,
    type PlayNotice,
    boardNotices,
    noticeSheet,
} from "./board-notices";
import { describePlayerClientStatus } from "./client-status";
import {
    type DecisionCountdown,
    decisionCountdown,
    openingCountdown,
    pendingCountdown,
} from "./countdown";
import {
    type DecisionAction,
    type DecisionStanding,
    type TilePlay,
    armedTileId,
    decisionActions,
    decisionStanding,
    escapeStep,
    intentsOf,
    pickedMeld,
    pickingRiichi,
    tilePlays,
} from "./decision-controls";
import { projectedTable } from "./discard-preview";
import { type HandOrder, arrangedHand, currentHandOrder } from "./hand-order";
import { takesIntent } from "./intents";
import { type LetterKey, keyCapLabel, keyCaps, letterKeys, spacePick } from "./letter-keys";
import { noYakuLeftBy } from "./no-yaku";
import { northOfferedForRon } from "./nuki";
import { decisionOf, startConfirmOf } from "./pending";
import { type PlayShortcuts, playShortcuts, stickerPickerOpen } from "./play-shortcuts";
import { PLAY_SWITCHES } from "./play-switches";
import {
    type FullscreenOffer,
    type PlayAction,
    type PlayCommand,
    type PlayUi,
    type WallHashCopyOutcome,
    intentCommand,
} from "./play-ui";
import { type ResultControls, resultControls, shownResultPage } from "./result-controls";
import { type CogAlert, type RoundTripDisplay, connectionDisplay } from "./round-trip";
import {
    type FailureDisplay,
    type LeaveControls,
    failureDisplay,
    leaveControls,
} from "./session-end";
import { type SettingsTab } from "./settings-menu";
import { isTurbo } from "./turbo";
import { type LiveClient, type LocalIntent, type PlayIntent, type PlaySwitch } from "./types";

/** A switch on the board: a play switch, or the hand's sorting, which is the view's alone. */
export type BoardSwitch = PlaySwitch | "auto_sort";

/**
 * A switch on the board: its letter, its label, whether it is on, and the command turning it, which turned on answers
 * the open decision the switch answers.
 */
export interface SwitchControl {
    readonly id: BoardSwitch;
    readonly letter: string;
    readonly label: string;
    readonly on: boolean;
    readonly command: PlayCommand;
}

export interface WallHashDisplay {
    readonly hash: string;
    readonly copy: WallHashCopyOutcome | null;
}

/**
 * What shows over the live board, in the overlay's precedence: an end that blocks the board, else the question leaving
 * mid-game asks, else the controls' help (naming right-click only while its shortcuts are on), else the game's info, else a notice the
 * player opened whole, else the opening screen's seating, else the table's own panel
 * (a result, the game's end from the viewer's seat), either coming back as the sheet closes.
 */
export type PlayPanel =
    | { readonly kind: "failure"; readonly failure: FailureDisplay }
    | { readonly kind: "leave" }
    | { readonly kind: "controls"; readonly input: InputSetting }
    | {
          readonly kind: "game_info";
          readonly rules: GameRulesDisplay;
          readonly rankedStakes: RankedStakesDisplay | null;
          readonly wallHash: WallHashDisplay | null;
      }
    | { readonly kind: "notice_sheet"; readonly sheet: NoticeSheetDisplay }
    | { readonly kind: "new_rank"; readonly newRank: NewRankDisplay }
    | TablePanel;

/**
 * The opening screen's controls: its OK while the dispatcher takes it (the start confirm, or a close), whether the seat
 * waits for the others on a start confirm it sent, and the whole seconds left on the screen.
 */
export interface OpeningControls {
    readonly action: PlayAction | null;
    readonly waiting: boolean;
    readonly secondsLeft: number | null;
}

export interface PlayAgainDisplay {
    readonly gameType: string;
    readonly isOpen: boolean;
}

/**
 * The seated player's sticker button and its picker: the player's own character, whether the picker is open, whether a
 * sticker may be sent now, when the last one's cooldown ends (null while none runs), and the character's set.
 */
export interface StickerPickerDisplay {
    readonly character: CharacterName;
    readonly open: boolean;
    readonly ready: boolean;
    readonly cooldownUntil: number | null;
    readonly stickers: readonly StickerFace[];
}

/** What Space sends in the letter layout: the tile or the control a key picked, as it plays now. */
export interface KeyPickDisplay {
    readonly command: PlayCommand;
    /** A tile, which Space plays only once the turn's draw shows; else a control. */
    readonly tile: boolean;
}

/** The panel over the live board, and whether it blocks the board: everything under it then takes no input. */
export interface PlayOverlay {
    readonly panel: PlayPanel;
    readonly blocksBoard: boolean;
}

/**
 * The live board as the viewer plays it: the table from its seat, its own hand's tiles marked by the open decision
 * (with the intent tapping each selectable one sends), the decision's buttons, its countdown and the seat's furiten.
 */
export interface PlayDisplay {
    readonly panelFade: PanelFade;
    /** A game against tsumogiri bots that ends with the player's leaving and saves nothing, a replay included. */
    readonly testPlay: boolean;
    readonly motion: BoardMotionCue;
    readonly motionPreview: BoardMotionPreview;
    readonly board: BoardDisplayState | null;
    /** The calls the board shows by their seats, from the viewer's seat; null with none. */
    readonly callouts: BoardCallouts | null;
    /** The stickers the board shows by their senders' plates, from the viewer's seat. */
    readonly stickers: BoardStickers;
    /** The opponents' plates' buttons that hide their stickers, from the viewer's seat; none before it is named or with stickers off. */
    readonly stickerMutes: readonly BoardStickerMute[];
    readonly armedTile: number | null;
    readonly tileAction: TileAction;
    readonly tileIntents: ReadonlyMap<number, LocalIntent>;
    readonly tileCounts: TileCounts | null;
    /** The viewer's waits by its plate while its hand is tenpai in a round of a game that gives hints; else none. */
    readonly waits: readonly BoardWaits[];
    /** The answerable decision's controls, ranked; none once answered. */
    readonly actions: readonly DecisionAction[];
    readonly decisionCapacity: number;
    /** The wait id of the decision open to an answer; null with none or once answered. */
    readonly openWaitId: number | null;
    /** Where the viewer's decision stands; null with none. */
    readonly decisionStanding: DecisionStanding | null;
    readonly shortcuts: PlayShortcuts;
    /** The board's keys by their physical codes (`letterKeys`). */
    readonly letterKeys: ReadonlyMap<string, LetterKey>;
    /** What Space sends; null with nothing picked. */
    readonly keyPick: KeyPickDisplay | null;
    /** What Space picks with nothing picked (`spacePick`); null with none. */
    readonly spacePick: LetterKey | null;
    readonly countdown: DecisionCountdown | null;
    /** The countdown of whatever the seat owes, a decision or a round confirm; null while it owes nothing. */
    readonly owedCountdown: DecisionCountdown | null;
    readonly showsFuritenMark: boolean;
    /** The game gives its players hints. */
    readonly hints: boolean;
    /** The play switches, while the player may turn them (a live seat in a round); else none. */
    readonly switches: readonly SwitchControl[];
    /** The play switches' names show beside their letters. */
    readonly switchNames: boolean;
    /** The result panel's controls while the viewer has a round result to confirm or waits on one; else null. */
    readonly result: ResultControls | null;
    /** What the finished game unlocked for the player; empty while they keep achievements hidden. */
    readonly unlocked: readonly GameEndAchievement[];
    readonly gameEndRank: GameEndRankDisplay | null;
    readonly newRank: NewRankDisplay | null;
    readonly playAgain: PlayAgainDisplay | null;
    /** The opening screen's controls while it shows; else null. */
    readonly opening: OpeningControls | null;
    /** The notices over the table, in `NoticeKind`'s order; none while a failure blocks the board. */
    readonly notices: readonly PlayNotice[];
    /** The end that stopped the session with its reason and a way back, or null; it tops the overlay. */
    readonly failure: FailureDisplay | null;
    /** No deal or snapshot has reached the table yet and nothing ended the session: the page waits, with no board. */
    readonly awaitingTable: boolean;
    readonly leave: LeaveControls;
    /** What shows over the board, or null while nothing does. */
    readonly overlay: PlayOverlay | null;
    /** The table's own panel under the leave question, which goes on beneath it, or under the new rank; null with neither. */
    readonly coveredPanel: TablePanel | null;
    /** The session's status, which the board's settings menu and the rotate panel show. */
    readonly status: SessionStatusDisplay;
    /** The socket's round trip, which the settings menu shows beside the status while connected. */
    readonly roundTrip: RoundTripDisplay | null;
    /** The settings cog's mark, or null while it has nothing to warn of. */
    readonly cogAlert: CogAlert | null;
    /** The settings menu in the board's corner is open; never under a panel that blocks the board. */
    readonly settingsOpen: boolean;
    readonly settingsTab: SettingsTab;
    /** The sticker button, for a seated player; null before the server names the viewer's seat or with stickers off. */
    readonly stickerPicker: StickerPickerDisplay | null;
    /** The game plays its sounds, as the settings menu's switch shows. */
    readonly soundOn: boolean;
    readonly animationsOn: boolean;
    readonly stickersOn: boolean;
    readonly keepAutoWin: boolean;
    /** The keyboard and mouse settings, as the settings menu shows them. */
    readonly input: InputSetting;
    readonly offersGameInfo: boolean;
    readonly fullscreenOffer: FullscreenOffer | null;
    readonly gameRuns: boolean;
    readonly offersLandscape: boolean;
}

const SWITCH_LABELS: Readonly<
    Record<BoardSwitch, { readonly letter: MessageKey; readonly label: MessageKey }>
> = {
    auto_discard: { label: "game.auto.discard", letter: "game.auto.discard_letter" },
    auto_sort: { label: "game.auto.sort", letter: "game.auto.sort_letter" },
    auto_win: { label: "game.auto.win", letter: "game.auto.win_letter" },
    no_calls: { label: "game.auto.no_call", letter: "game.auto.no_call_letter" },
};

function playTile(tile: HandTile, plays: ReadonlyMap<number, TilePlay>): HandTile {
    const play = tile.tileId === undefined ? undefined : plays.get(tile.tileId);
    if (play === undefined || tile.show !== "face" || tile.tileId === undefined) {
        return tile;
    }
    return { face: tile.face, show: "face", state: play.state, tileId: tile.tileId };
}

function playHand(
    player: BoardPlayerDisplay,
    plays: ReadonlyMap<number, TilePlay>,
): BoardPlayerDisplay {
    return {
        ...player,
        drawnTile: player.drawnTile === undefined ? undefined : playTile(player.drawnTile, plays),
        hand: player.hand.map((tile) => playTile(tile, plays)),
    };
}

/**
 * The kan an open chankan offer names, by its seat's board position and its index in that seat's melds: the meld holding
 * a tile of the named kind, since the named tile may be a closed kan's face-down end. Null with no chankan open.
 */
function chankanSource(
    state: LiveClient,
    table: TableState,
): { readonly position: SeatPosition; readonly meld: number } | null {
    const decision = decisionOf(state);
    if (
        decision?.kind !== "call" ||
        decision.callType !== CALL_TYPE.CHANKAN ||
        state.viewerSeat === null
    ) {
        return null;
    }
    const kind = tileType(decision.tileId);
    const melds = table.players.find((player) => player.seat === decision.fromSeat)?.melds ?? [];
    const meld = melds.findIndex((record) =>
        record.tileIds.some((tileId) => tileType(tileId) === kind),
    );
    return meld === -1
        ? null
        : { meld, position: seatPosition(table, state.viewerSeat, decision.fromSeat) };
}

function viewerBoard(
    state: LiveClient,
    table: TableState,
    { order, plays }: { order: HandOrder | null; plays: ReadonlyMap<number, TilePlay> },
): BoardDisplayState | null {
    const { viewerSeat } = state;
    if (viewerSeat === null) {
        return null;
    }
    const board = tableStateToDisplayState(
        tableUnpaidUnderResult(table, { overGameEnd: state.showsLastResult }),
        { bottomSeat: viewerSeat, reveal: "bottom" },
    );
    if (board === null) {
        return null;
    }
    const source = chankanSource(state, table);
    function marked(player: BoardPlayerDisplay): BoardPlayerDisplay {
        return source?.position === player.position
            ? { ...player, sourceMeld: source.meld }
            : player;
    }
    const sourceNorth = northOfferedForRon(decisionOf(state));
    const players = board.players.map((player) =>
        marked(
            player.position === "bottom" ? playHand(arrangedHand(player, order), plays) : player,
        ),
    );
    return sourceNorth === undefined ? { ...board, players } : { ...board, players, sourceNorth };
}

/** A play switch as the board shows it, on or off, turned by its intent. */
export function switchControl(playSwitch: PlaySwitch, on: boolean): SwitchControl {
    const { label, letter } = SWITCH_LABELS[playSwitch];
    return {
        command: intentCommand({ playSwitch, type: "toggle_switch" }),
        id: playSwitch,
        label: t(label),
        letter: t(letter),
        on,
    };
}

/** The hand's sorting as the board shows it: on until the player lays the row by hand or turns it off. */
export function sortControl(on: boolean): SwitchControl {
    const { label, letter } = SWITCH_LABELS.auto_sort;
    return {
        command: { kind: "toggle_auto_sort" },
        id: "auto_sort",
        label: t(label),
        letter: t(letter),
        on,
    };
}

/**
 * The switches as the board shows them, the sorting first, then each play switch turned by its intent, while the
 * dispatcher takes that; none while it takes no play switch.
 */
function switchControls(state: LiveClient, ui: PlayUi): SwitchControl[] {
    const plays = PLAY_SWITCHES.filter((playSwitch) =>
        takesIntent(state, { playSwitch, type: "toggle_switch" }),
    ).map((playSwitch) => switchControl(playSwitch, state.switches[playSwitch]));
    const sorting = currentHandOrder(state, ui.handOrder) === null;
    return plays.length === 0 ? [] : [sortControl(sorting), ...plays];
}

const CONFIRM_OPENING: PlayIntent = { type: "confirm_opening" };

/**
 * The opening screen's controls while it shows: its OK while the dispatcher takes it, else, once the seat sent its
 * start confirm or a snapshot found it in, that it waits for the others; the seconds left either way.
 */
function openingControls(state: LiveClient): OpeningControls | null {
    if (state.opening.kind !== "showing") {
        return null;
    }
    const startConfirm = startConfirmOf(state);
    const action: PlayAction | null = takesIntent(state, CONFIRM_OPENING)
        ? {
              command: intentCommand(CONFIRM_OPENING),
              label: t("common.ok"),
              pressed: null,
              tiles: [],
          }
        : null;
    return {
        action,
        secondsLeft: openingCountdown(state),
        waiting: startConfirm?.kind === "sent" || startConfirm?.kind === "confirmed",
    };
}

/** The live calls as the viewer's board shows them, keyed by the move that produced them. */
function liveCallouts(state: LiveClient): BoardCallouts | null {
    const { calls, table, viewerSeat } = state;
    if (calls === null || viewerSeat === null) {
        return null;
    }
    return {
        announced: true,
        items: boardCallouts(calls.calls, viewerSeat, table),
        key: calls,
    };
}

/**
 * The live stickers as the viewer's board shows them; none before the server names the viewer's seat or while the
 * player keeps stickers off.
 */
function liveStickers(state: LiveClient, { stickersOn }: PlayUi): BoardStickers {
    const { stickers, table, viewerSeat } = state;
    return viewerSeat === null || !stickersOn ? [] : boardStickers(stickers, viewerSeat, table);
}

/**
 * Each opponent's sticker control, which its plate opens, hiding that seat's stickers while pressed; none with
 * stickers off.
 */
function stickerMutes(
    state: LiveClient,
    { plateMenu, stickersOn }: PlayUi,
): readonly BoardStickerMute[] {
    const { stickerMutedSeats, table, viewerSeat } = state;
    if (viewerSeat === null || !stickersOn) {
        return [];
    }
    return table.players
        .filter(({ seat }) => seat !== viewerSeat)
        .map(({ seat }) => ({
            muted: stickerMutedSeats.includes(seat),
            open: plateMenu === seat,
            position: seatPosition(table, viewerSeat, seat),
            seat,
        }));
}

/**
 * The sticker button for the viewer's seat, its picker open only while no panel blocks the board, offering what the
 * dispatcher takes (`takesIntent`); none while the player keeps stickers off.
 */
function stickerPicker(
    state: LiveClient,
    ui: PlayUi,
    overlay: PlayOverlay | null,
): StickerPickerDisplay | null {
    const viewer = state.table.players.find((player) => player.seat === state.viewerSeat);
    if (viewer === undefined || !ui.stickersOn) {
        return null;
    }
    return {
        character: characterName(viewer.character),
        cooldownUntil: state.stickerReadyAt,
        open: stickerPickerOpen(ui, overlay),
        ready: takesIntent(state, { sticker: 1, type: "send_sticker" }),
        stickers: characterStickerFaces(viewer.character),
    };
}

/** What the overlay is chosen from, mapped once for the display beside it. */
interface OverlaySource {
    readonly failure: FailureDisplay | null;
    readonly leave: LeaveControls;
    readonly notices: readonly PlayNotice[];
    readonly resultPage: number;
}

function liveResultPresentation(state: LiveClient): ResultPresentation {
    if (state.boardMotion.mode !== "step") {
        return "settled";
    }
    return isTurbo(state) ? "held_briefly" : "held";
}

/** The panel over the table that leaves the board playable: the opening screen's seating, else the table's own. */
function shownTablePanel(
    state: LiveClient,
    { resultPage }: Pick<OverlaySource, "resultPage">,
): TablePanel | null {
    if (state.opening.kind === "showing") {
        return tableSeatingPanel(state.table, state.viewerSeat);
    }
    return tablePanel(state.table, {
        bottomSeat: state.viewerSeat ?? 0,
        overGameEnd: state.showsLastResult,
        page: resultPage,
        resultPresentation: liveResultPresentation(state),
        viewerFuriten: state.furiten,
        viewerSeat: state.viewerSeat,
    });
}

function liveRulesDisplay({ table, timer }: LiveClient): GameRulesDisplay | null {
    return gameRulesDisplay(
        table,
        timer === null
            ? null
            : { bankSeconds: timer.maxBankSeconds, turnSeconds: timer.baseTurnSeconds },
    );
}

function wallHashDisplay({ table }: LiveClient, { wallHashCopy }: PlayUi): WallHashDisplay | null {
    const hash = table.wallHash;
    return hash === null
        ? null
        : { copy: wallHashCopy?.hash === hash ? wallHashCopy.outcome : null, hash };
}

function viewerNewRank({ rankedSettled, table, viewerSeat }: LiveClient): NewRankDisplay | null {
    return newRankDisplay(table, viewerSeat, rankedSettled);
}

/** The panel the player opened over the board, which blocks it: the leave question, the controls' help, the game's info or a notice's sheet. */
function openedPanel(
    state: LiveClient,
    ui: PlayUi,
    { leave, notices }: Pick<OverlaySource, "leave" | "notices">,
): PlayPanel | null {
    if (leave.confirming) {
        return { kind: "leave" };
    }
    if (ui.controlsHelp) {
        return { input: ui.input, kind: "controls" };
    }
    const rules = liveRulesDisplay(state);
    if (ui.gameInfoOpen && rules !== null) {
        return {
            kind: "game_info",
            rankedStakes: rankedStakesDisplay(state.table, state.viewerSeat),
            rules,
            wallHash: wallHashDisplay(state, ui),
        };
    }
    const sheet = noticeSheet(state, ui, notices);
    if (sheet !== null) {
        return { kind: "notice_sheet", sheet };
    }
    const newRank = ui.newRankOpen ? viewerNewRank(state) : null;
    return newRank === null ? null : { kind: "new_rank", newRank };
}

/** The panel over the live board in the overlay's precedence; null while nothing shows over it. */
function playOverlay(state: LiveClient, ui: PlayUi, source: OverlaySource): PlayOverlay | null {
    const { failure } = source;
    if (failure !== null) {
        return { blocksBoard: true, panel: { failure, kind: "failure" } };
    }
    const opened = openedPanel(state, ui, source);
    if (opened !== null) {
        return { blocksBoard: true, panel: opened };
    }
    const panel = shownTablePanel(state, source);
    return panel === null ? null : { blocksBoard: false, panel };
}

function pointedTile(
    state: LiveClient,
    ui: PlayUi,
    plays: ReadonlyMap<number, TilePlay>,
): number | null {
    const pointed = armedTileId(state, ui) ?? ui.hoveredTileId;
    return pointed !== null && intentsOf(plays).has(pointed) ? pointed : null;
}

function waitTiles(
    kinds: readonly number[],
    noYaku: readonly number[],
    seen: ReadonlySet<number>,
): TileCounts["tiles"] {
    return kinds.map((kind) => ({
        face: kindFace(kind),
        lacksYaku: noYaku.includes(kind),
        left: copiesLeft(kind, seen),
    }));
}

/** Riichi is a yaku, so a riichi discard being picked leaves no wait without one. */
function waitsAfterDiscard(
    { furiten, noYaku, table, viewerSeat }: LiveClient,
    discarded: number | null,
    picksRiichi: boolean,
): TileCounts | null {
    const viewer = table.players.find((player) => player.seat === viewerSeat);
    if (viewer === undefined || discarded === null || table.options?.hints !== true) {
        return null;
    }
    const left = handAfterDiscard(viewer, discarded);
    const kinds = settledWaits(left);
    if (kinds.length === 0) {
        return null;
    }
    const seen = seenTiles(table, [viewer.seat]);
    return {
        isFuriten: isViewerFuriten(kinds, left, { isFuriten: furiten, isRiichi: viewer.isRiichi }),
        tiles: waitTiles(kinds, picksRiichi ? [] : noYakuLeftBy(noYaku, discarded), seen),
    };
}

/**
 * None for a riichi, picked or sent, nor while the viewer is offered a win, whose yaku may be one of the moment or the
 * self-draw's own.
 */
function shownNoYaku(state: LiveClient, ui: PlayUi): readonly number[] {
    const preview = ui.discardPreview;
    if (preview !== null) {
        return preview.isRiichi ? [] : noYakuLeftBy(state.noYaku, preview.tileId);
    }
    if (pickingRiichi(state, ui)) {
        return [];
    }
    const isOfferedWin = decisionOf(state)?.offers.some(
        ({ kind }) => kind === "ron" || kind === "tsumo",
    );
    return isOfferedWin === true ? [] : state.noYaku.settled;
}

function isViewerShownFuriten({ furiten, viewerSeat }: LiveClient, table: TableState): boolean {
    const viewer = table.players.find((player) => player.seat === viewerSeat);
    if (viewer === undefined || table.phase !== "in_round") {
        return false;
    }
    if (table.lastDiscardSeat !== viewer.seat) {
        return furiten;
    }
    const wasInRiichiBeforeDiscard = viewer.isRiichi && viewer.discards.at(-1)?.isRiichi !== true;
    return isViewerFuriten(settledWaits(viewer), viewer, {
        isFuriten: furiten,
        isRiichi: wasInRiichiBeforeDiscard,
    });
}

function viewerWaits(
    { viewerSeat }: LiveClient,
    table: TableState,
    { isFuriten, noYaku }: { readonly isFuriten: boolean; readonly noYaku: readonly number[] },
): BoardWaits[] {
    const viewer = table.players.find((player) => player.seat === viewerSeat);
    if (viewer === undefined || table.phase !== "in_round" || table.options?.hints !== true) {
        return [];
    }
    const kinds = settledWaits(viewer);
    if (kinds.length === 0) {
        return [];
    }
    const seen = seenTiles(table, [viewer.seat]);
    return [
        {
            isFuriten,
            position: "bottom",
            tiles: waitTiles(kinds, noYaku, seen),
        },
    ];
}

/**
 * The board and the viewer's waits, both from the table as a sent discard not yet answered leaves it, the hand's row
 * in the player's order.
 */
function shownBoard(
    state: LiveClient,
    plays: ReadonlyMap<number, TilePlay>,
    ui: PlayUi,
): Pick<PlayDisplay, "board" | "showsFuritenMark" | "waits"> {
    const { discardPreview, handOrder } = ui;
    const table =
        discardPreview === null ? state.table : projectedTable(state.table, discardPreview);
    const order = currentHandOrder(state, handOrder);
    const isFuriten = isViewerShownFuriten(state, table);
    const waits = viewerWaits(state, table, {
        isFuriten,
        noYaku: shownNoYaku(state, ui),
    });
    return {
        board: viewerBoard(state, table, { order, plays }),
        showsFuritenMark: isFuriten && waits.length === 0,
        waits,
    };
}

function sameCommand(first: PlayCommand, second: PlayCommand): boolean {
    return JSON.stringify(first) === JSON.stringify(second);
}

/** What Space sends: the control a key picked while the decision still shows it, else a key's tile while it plays. */
function keyPickOf(
    ui: PlayUi,
    actions: readonly DecisionAction[],
    tileIntents: ReadonlyMap<number, LocalIntent>,
): KeyPickDisplay | null {
    const { armedTile, keyAction } = ui;
    if (keyAction !== null) {
        const shown = actions.some((action) => sameCommand(action.command, keyAction.command));
        return shown ? { command: keyAction.command, tile: false } : null;
    }
    const intent = armedTile?.by === "key" ? tileIntents.get(armedTile.tileId) : undefined;
    return intent === undefined ? null : { command: intentCommand(intent), tile: true };
}

function withTileCaps(
    player: BoardPlayerDisplay,
    caps: ReadonlyMap<number, string>,
): BoardPlayerDisplay {
    function capped(tile: HandTile): HandTile {
        const code = tile.state === undefined ? undefined : caps.get(tile.tileId);
        return code === undefined || tile.state === undefined
            ? tile
            : { ...tile, keyCap: keyCapLabel(code) };
    }
    return {
        ...player,
        drawnTile: player.drawnTile === undefined ? undefined : capped(player.drawnTile),
        hand: player.hand.map(capped),
    };
}

/**
 * The keys over the board: what each does, what Space sends, each control's key and whether a key picked it, and,
 * with key hints on, each tile's key under it.
 */
function letterLayout(
    ui: PlayUi,
    board: BoardDisplayState | null,
    actions: readonly DecisionAction[],
    tileIntents: ReadonlyMap<number, LocalIntent>,
): Pick<PlayDisplay, "actions" | "board" | "keyPick" | "letterKeys" | "spacePick"> {
    const bottom = board === null ? undefined : atPosition(board.players, "bottom");
    const keys = letterKeys(
        bottom === undefined ? null : { drawn: bottom.drawnTile, tiles: bottom.hand },
        actions,
    );
    const caps = keyCaps(keys);
    const keyPick = keyPickOf(ui, actions, tileIntents);
    const picked = keyPick?.tile === false ? keyPick.command : null;
    const keyedActions = actions.map((action) => ({
        ...action,
        keyCode: caps.commands.get(JSON.stringify(action.command)) ?? null,
        picked: picked !== null && sameCommand(action.command, picked),
    }));
    const space = spacePick(keys, actions);
    if (board === null || bottom === undefined || !ui.input.keyHints) {
        return { actions: keyedActions, board, keyPick, letterKeys: keys, spacePick: space };
    }
    const players = board.players.map((player) =>
        player === bottom ? withTileCaps(player, caps.tiles) : player,
    );
    return {
        actions: keyedActions,
        board: { ...board, players },
        keyPick,
        letterKeys: keys,
        spacePick: space,
    };
}

/** The open decision's controls and the shortcuts that reach them and the page's own controls. */
function decisionKeys(
    state: LiveClient,
    ui: PlayUi,
    overlay: PlayOverlay | null,
): Pick<PlayDisplay, "actions" | "decisionCapacity" | "shortcuts"> {
    const { actions, decisionCapacity } = decisionActions(state, ui);
    const step = escapeStep(state, ui);
    return {
        actions,
        decisionCapacity,
        shortcuts: playShortcuts(state, ui, { overlay, step }),
    };
}

/**
 * The live board a client state shows its viewer, with the view's `ui` beside it: the table from the viewer's seat
 * with only its own hand face up, and the open decision as the hand's playable tiles and the buttons around them.
 * What may be played is the dispatcher's answer (`takesIntent`), never a rule restated here, so the board offers
 * exactly what stepping the intent would send.
 */
/** No deal or snapshot has reached the table yet and nothing ended the session: the page has no board to show. */
export function awaitsTable(state: LiveClient): boolean {
    return failureDisplay(state.session) === null && state.table.phase === "pre_game";
}

function gameRuns({ session, table: { phase } }: LiveClient): boolean {
    return !hasEnded(session) && (phase === "in_round" || phase === "round_ended");
}

/**
 * The game's first deal has just come, its start screen open, and nothing since: no snapshot (whose start confirm may
 * be near its end), no draw, no end. Only then may the page keep the board under its loader a moment.
 */
export function dealtGameStart(state: LiveClient): boolean {
    const { boardMotion, opening } = state;
    return (
        failureDisplay(state.session) === null &&
        boardMotion.mode === "step" &&
        opening.kind === "showing" &&
        opening.cause === "start"
    );
}

/** What the waiting screen shows under the page loader's line: the notices. */
export type WaitingScreenView = Pick<PlayDisplay, "notices">;

function openWaitIdOf(state: LiveClient): number | null {
    const decision = decisionOf(state);
    return decision === null || decision.status.kind === "submitted" ? null : decision.waitId;
}

function playAgainDisplay({
    rankedSettled,
    socketClosedAfterGameEnd,
    table,
}: LiveClient): PlayAgainDisplay | null {
    const gameType = rankedGameTypeToPlayAgain(table);
    return gameType === null
        ? null
        : { gameType, isOpen: rankedSettled !== null || socketClosedAfterGameEnd };
}

export function playDisplay(state: LiveClient, ui: PlayUi): PlayDisplay {
    const { table, viewerSeat } = state;
    const viewer = table.players.find((player) => player.seat === viewerSeat);
    const picking = pickingRiichi(state, ui);
    const armedTile = armedTileId(state, ui);
    const picksKanOnTurn = decisionOf(state)?.kind === "turn" && pickedMeld(state, ui) !== null;
    const plays =
        viewer === undefined || picksKanOnTurn
            ? new Map<number, TilePlay>()
            : tilePlays(state, viewer, { armed: armedTile, picking });
    const source: OverlaySource = {
        failure: failureDisplay(state.session),
        leave: leaveControls(state, ui),
        notices: boardNotices(state, ui),
        resultPage: shownResultPage(table, ui),
    };
    const { failure, leave, notices, resultPage } = source;
    const overlay = playOverlay(state, ui, source);
    const coversTablePanel = overlay?.panel.kind === "leave" || overlay?.panel.kind === "new_rank";
    const coveredPanel = coversTablePanel ? shownTablePanel(state, source) : null;
    const { actions, decisionCapacity, shortcuts } = decisionKeys(state, ui, overlay);
    const tileIntents = intentsOf(plays);
    const shown = shownBoard(state, plays, ui);
    return {
        ...letterLayout(ui, shown.board, actions, tileIntents),
        animationsOn: ui.animationsOn,
        armedTile,
        awaitingTable: awaitsTable(state),
        callouts: liveCallouts(state),
        countdown: decisionCountdown(state),
        coveredPanel,
        decisionCapacity,
        decisionStanding: decisionStanding(state),
        failure,
        fullscreenOffer: ui.fullscreenOffer,
        gameEndRank: gameEndRankDisplay(
            table,
            viewerSeat,
            state.rankedSettled,
            !state.socketClosedAfterGameEnd,
        ),
        gameRuns: gameRuns(state),
        hints: table.options?.hints === true,
        input: ui.input,
        keepAutoWin: state.keepAutoWin,
        leave,
        motion: state.boardMotion,
        motionPreview: { id: ui.discardPreview?.waitId ?? null, outcome: ui.previewOutcome },
        newRank: viewerNewRank(state),
        notices,
        offersGameInfo: table.gameType !== null,
        offersLandscape: ui.canEnterLandscape && !hasEnded(state.session),
        openWaitId: openWaitIdOf(state),
        opening: openingControls(state),
        overlay,
        owedCountdown: pendingCountdown(state),
        panelFade: panelFade((coveredPanel ?? overlay?.panel)?.kind, state.boardMotion.mode),
        playAgain: playAgainDisplay(state),
        result: resultControls(state, resultPage),
        settingsOpen: ui.settingsOpen && overlay?.blocksBoard !== true,
        settingsTab: ui.settingsTab,
        shortcuts,
        showsFuritenMark: shown.showsFuritenMark,
        soundOn: ui.soundOn,
        stickerMutes: stickerMutes(state, ui),
        stickerPicker: stickerPicker(state, ui, overlay),
        stickers: liveStickers(state, ui),
        stickersOn: ui.stickersOn,
        switchNames: ui.switchNames,
        switches: switchControls(state, ui),
        testPlay: table.options?.testPlay === true,
        tileAction: picking ? "riichi_discard" : "discard",
        tileCounts: waitsAfterDiscard(state, pointedTile(state, ui, plays), picking),
        tileIntents,
        unlocked: ui.achievementsShown ? state.unlocked : [],
        waits: shown.waits,
        ...connectionDisplay(describePlayerClientStatus(state), ui.roundTripMs, ui.serverStalled),
    };
}
