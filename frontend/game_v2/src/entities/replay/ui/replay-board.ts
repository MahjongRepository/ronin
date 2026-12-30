import { type TemplateResult, html, nothing } from "lit-html";

import {
    GameMenu,
    type InputSetting,
    LeaveButton,
    type LeaveControlProps,
    LeaveQuestion,
    type SettingsTab,
} from "@/entities/client";
import { type ReplayDisplay } from "@/entities/replay/lib/replay-display";
import { type ReplayCursor, lastCursor } from "@/entities/replay/model/replay-cursor";
import { showsHand } from "@/entities/replay/model/replay-page-loaded";
import {
    type LoadedReplayScreen,
    type ObserveCountdown,
    type StepDirection,
    type WallOpener,
} from "@/entities/replay/model/replay-page-screen";
import {
    GameBoard,
    GameStartDisplay,
    PANEL_CONTROL_FOCUS_KEY,
    type PanelAction,
    type SeatPosition,
    type TablePanelControls,
    TablePanelDisplay,
    atPosition,
    observeSeatingDisplay,
    panelHoldMs,
} from "@/entities/table";
import { type Locale, type WindScript, t } from "@/shared/i18n";
import { type SetBoardAppearance, type ShortcutKeys } from "@/shared/lib";

import {
    ControlsToggle,
    REPLAY_WALL_ID,
    ReplayControls,
    ReplayStatus,
    keepFocus,
} from "./replay-controls";
import { ReplayTools } from "./replay-tools";
import { RoundList } from "./round-list";
import { WallPanel } from "./wall-panel";

/** The focus key the seating's Start renders, so the page focuses it as the seating opens. */
export const SEATING_START_FOCUS_KEY = "seating-start";

const MINUTE_MS = 60_000;

/** Where a page that cannot show its replay, or the game's end, sends the reader. */
export interface ReplayLinks {
    readonly lobby: string;
    readonly history: string;
    /** This game's saved replay, where an observed game the server no longer holds sends the viewer. */
    readonly replay: string;
    /** This game's log as a download for AI review. */
    readonly aiReview: string;
}

/** What the board's controls, panel, nameplates and menu ask of the page. */
export interface ReplayBoardHandlers {
    readonly move: (cursor: ReplayCursor) => void;
    readonly showResultPage: (page: number) => void;
    /** A result's OK, which steps on from its last page. */
    readonly passResult: () => void;
    /** Views the board from the seat at a board position, a nameplate's. */
    readonly viewPosition: (position: SeatPosition) => void;
    /** Views the board from a table's seat, the seating's. */
    readonly viewSeat: (seat: number) => void;
    readonly nextView: () => void;
    readonly toggleRoundList: () => void;
    /** Opens the round list on why the replay is not the whole game, or closes it. */
    readonly toggleRoundListReason: () => void;
    readonly closeRoundList: () => void;
    readonly selectRound: (start: ReplayCursor) => void;
    readonly toggleTools: () => void;
    readonly closeTools: () => void;
    readonly toggleWall: (opener: WallOpener) => void;
    readonly closeWall: () => void;
    readonly copyWall: () => void;
    readonly copyHand: () => void;
    readonly analyzeHand: () => void;
    readonly toggleTsumogiri: () => void;
    readonly toggleHints: () => void;
    readonly toggleRonpai: () => void;
    readonly askLeave: () => void;
    readonly cancelLeave: () => void;
    readonly start: () => void;
    readonly stepPress: (direction: StepDirection, event: PointerEvent) => void;
    readonly stepClick: (direction: StepDirection) => void;
    readonly togglePlay: () => void;
    readonly toggleHands: () => void;
    readonly toggleControls: () => void;
    readonly toggleSettings: () => void;
    readonly closeSettings: () => void;
    readonly selectSettingsTab: (tab: SettingsTab) => void;
    readonly toggleSound: () => void;
    readonly playVolumeSample: () => void;
    readonly toggleAnimations: () => void;
    readonly toggleStickers: () => void;
    readonly setInput: (input: InputSetting) => void;
    readonly toggleKeepAutoWin: () => void;
    readonly setLanguage: (locale: Locale) => void;
    readonly setWinds: (script: WindScript) => void;
    readonly setBoardAppearance: SetBoardAppearance;
}

export interface ReplayBoardProps {
    readonly screen: LoadedReplayScreen;
    readonly display: ReplayDisplay;
    readonly links: ReplayLinks;
    readonly handlers: ReplayBoardHandlers;
    /** Whose shortcut names the tools show. */
    readonly shortcuts: ShortcutKeys;
}

function toolsTemplate({
    display,
    handlers,
    links,
    screen,
    shortcuts,
}: Pick<ReplayBoardProps, "display" | "handlers" | "links" | "screen" | "shortcuts">):
    | TemplateResult
    | typeof nothing {
    return screen.toolsOpen
        ? ReplayTools({
              aiReviewUrl: display.offersAiReview ? links.aiReview : null,
              hideHands: screen.hideHands,
              onAnalyzeHand: handlers.analyzeHand,
              onClose: handlers.closeTools,
              onCopyHand: handlers.copyHand,
              onOpenWall: display.wall === null ? null : () => handlers.toggleWall("tools"),
              onToggleHands: handlers.toggleHands,
              onToggleHints: handlers.toggleHints,
              onToggleRonpai: handlers.toggleRonpai,
              onToggleTsumogiri: handlers.toggleTsumogiri,
              shortcuts,
              showHints: screen.showHints,
              showRonpai: screen.showRonpai,
              showTsumogiri: screen.showTsumogiri,
              showsHand: showsHand(screen),
          })
        : nothing;
}

function wallTemplate({
    display: { wall },
    handlers,
    screen,
}: ReplayBoardProps): TemplateResult | typeof nothing {
    return screen.wallOpen === null || wall === null
        ? nothing
        : WallPanel({ onClose: handlers.closeWall, onCopy: handlers.copyWall, wall });
}

/** What the round list's last row goes to: the game's end, a live game's newest stop, or where the recording ends. */
function endSummary(display: ReplayDisplay): string {
    return display.incomplete === null
        ? t("replay.rounds.end_game")
        : t("replay.rounds.end_recording");
}

/**
 * The replay's moves and options over the board's band, and the round list or the tools' menu over the board while
 * it is open.
 */
function controlsTemplate(props: ReplayBoardProps): TemplateResult {
    const { display, handlers, screen } = props;
    const { autoplay, replay, roundListOpen } = screen;
    const observing = screen.observe !== null;
    const last = lastCursor(replay.navigation);
    const end =
        last === null
            ? null
            : {
                  current: display.moves.last === null,
                  cursor: last,
                  summary: endSummary(display),
              };
    const roundList =
        roundListOpen && !observing
            ? RoundList({
                  end,
                  incomplete: display.incomplete,
                  onClose: handlers.closeRoundList,
                  onSelect: handlers.selectRound,
                  rows: display.rounds,
              })
            : nothing;
    const bottomPlate = display.board && atPosition(display.board.nameplates, "bottom");
    return html`<div class="replay-controls ${observing || screen.showControls ? "" : "replay-controls--hidden"}" data-replay-controls>${ReplayControls(
        {
            moves: display.moves,
            observing,
            onMove: handlers.move,
            onNextView: handlers.nextView,
            onStepClick: handlers.stepClick,
            onStepPress: handlers.stepPress,
            onTogglePlay: handlers.togglePlay,
            onToggleRoundList: handlers.toggleRoundList,
            onToggleTools: handlers.toggleTools,
            playback: { playing: autoplay.playing },
            roundListOpen,
            toolsOpen: screen.toolsOpen,
            turnsOf: bottomPlate?.name ?? null,
        },
    )}${roundList}${toolsTemplate(props)}</div>`;
}

function liveDetail(delayMs: number): string {
    return delayMs === 0
        ? t("replay.observe.live_detail")
        : t("replay.observe.delayed_detail", { count: Math.ceil(delayMs / MINUTE_MS) });
}

/** The ways back from the game's end: the lobby and the game history. */
function endActions(lobby: string, history: string): readonly PanelAction[] {
    return [
        { href: lobby, kind: "link", label: t("common.lobby") },
        { href: history, kind: "link", label: t("common.game_history"), primary: true },
    ];
}

/**
 * A result's OK on its last page, the live game's in the same corner, where the replay goes on from it; a page before
 * the last keeps its panel's Next there. It takes no focus as it shows or by a pointer, so
 * Space goes on playing the replay.
 */
function resultOk({
    display: { moves, overlay },
    handlers,
    screen,
}: ReplayBoardProps): TemplateResult | undefined {
    const onLastPage =
        overlay?.kind === "result" && overlay.display.page >= overlay.display.pageCount - 1;
    if (screen.observe !== null || !onLastPage || moves.next === null) {
        return undefined;
    }
    return html`<span class="round-end-result__controls"
        ><button
            type="button"
            class="round-end-result__confirm"
            data-focus-key=${PANEL_CONTROL_FOCUS_KEY}
            @mousedown=${keepFocus}
            @click=${handlers.passResult}
        ><span class="round-end-result__confirm-label">${t("common.ok")}</span></button></span
    >`;
}

/**
 * The replay's board: the table at the display's stop, its panel (the seating's Start, a result, the game's end), the
 * replay's controls and status in the band, the controls' toggle in the play switches' slot, and the settings menu in
 * the corner. A nameplate press views that seat,
 * as a press of its name on the seating does.
 */
export function ReplayBoard(props: ReplayBoardProps): TemplateResult {
    const { display, handlers, links, screen } = props;
    const { overlay } = display;
    const { lobby } = links;
    const observing = screen.observe !== null;
    const controls: TablePanelControls = {
        animationsOn: screen.animationsOn,
        endActions: endActions(lobby, links.history),
        onPage: observing ? undefined : handlers.showResultPage,
        onPickSeat: handlers.viewSeat,
        resultControls: resultOk(props),
        seatingActions: [
            {
                focusKey: SEATING_START_FOCUS_KEY,
                kind: "button",
                label: t("replay.start"),
                onClick: handlers.start,
                primary: true,
            },
        ],
    };
    const leave = leaveControl(handlers);
    return GameBoard({
        animationsOn: screen.animationsOn,
        callouts: display.callouts,
        debug: false,
        doraPress:
            display.wall === null
                ? undefined
                : {
                      controls: { expanded: screen.wallOpen !== null, id: REPLAY_WALL_ID },
                      onPress: () => handlers.toggleWall("dora"),
                      opens: t("replay.wall.title"),
                  },
        hints: screen.showHints,
        inert: screen.confirmingLeave,
        leave: LeaveButton(leave),
        menu: GameMenu({
            animationsOn: screen.animationsOn,
            backdrop: true,
            input: { onChange: handlers.setInput, setting: screen.input },
            keepAutoWin: { on: screen.keepAutoWin, onToggle: handlers.toggleKeepAutoWin },
            leave,
            onBoardAppearance: handlers.setBoardAppearance,
            onClose: handlers.closeSettings,
            onLanguage: handlers.setLanguage,
            onSelectTab: handlers.selectSettingsTab,
            onToggleAnimations: handlers.toggleAnimations,
            onToggleOpen: handlers.toggleSettings,
            onToggleSound: handlers.toggleSound,
            onVolumeSample: handlers.playVolumeSample,
            onWinds: handlers.setWinds,
            open: screen.settingsOpen,
            soundOn: screen.soundOn,
            status: null,
            stickers: { on: screen.stickersOn, onToggle: handlers.toggleStickers },
            tab: screen.settingsTab,
        }),
        motion: display.motion,
        onViewSeat: handlers.viewPosition,
        overlay: overlay === null ? undefined : TablePanelDisplay(overlay, controls),
        overlayHoldMs: panelHoldMs(overlay),
        overlayKey: overlay?.kind === "seating" ? "seating" : "table",
        panelFade: display.panelFade,
        question: screen.confirmingLeave
            ? leaveQuestion(props, observing ? "replay.observe.leave" : "replay.leave.title")
            : undefined,
        replay: {
            controls: html`${controlsTemplate(props)}${wallTemplate(props)}`,
            liveDetail:
                screen.observe !== null && display.stream === "live"
                    ? liveDetail(screen.observe.delayMs)
                    : null,
            marksTsumogiri: screen.showTsumogiri,
            observed: observing,
            status: ReplayStatus({
                details: observing
                    ? null
                    : { onToggle: handlers.toggleRoundListReason, open: screen.roundListOpen },
                display,
                replayUrl: links.replay,
                textCopy: screen.textCopy,
            }),
        },
        state: display.board,
        stickers: display.stickers,
        switches: observing
            ? undefined
            : ControlsToggle({ onToggle: handlers.toggleControls, shown: screen.showControls }),
        tileCounts: display.tileCounts,
        waits: display.waits,
    });
}

function leaveControl({ askLeave }: Pick<ReplayBoardHandlers, "askLeave">): LeaveControlProps {
    return { asks: true, label: t("common.back_to_lobby"), onLeave: askLeave };
}

function leaveQuestion(
    { handlers, links }: Pick<ReplayBoardProps, "handlers" | "links">,
    title: "replay.leave.title" | "replay.observe.leave",
): TemplateResult {
    return LeaveQuestion({
        leave: { href: links.lobby, kind: "link" },
        onStay: handlers.cancelLeave,
        title: t(title),
    });
}

function countdownTime(remainingMs: number): string {
    const seconds = Math.ceil(remainingMs / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function countdownLabel({ handByHand, remainingMs }: ObserveCountdown): string {
    if (remainingMs > 0) {
        return t("replay.observe.countdown", { time: countdownTime(remainingMs) });
    }
    return t(handByHand ? "replay.observe.after_round" : "replay.observe.starting");
}

function ObserveCountdownControls(countdown: ObserveCountdown): TemplateResult {
    return html`<div class="seating__actions seating__actions--observe">
        <p class="seating__note">${liveDetail(countdown.delayMs)}</p>
        <button type="button" class="seating__action seating__confirm" disabled>
            <span class="seating__confirm-label"><span>${countdownLabel(countdown)}</span></span>
        </button>
    </div>`;
}

export interface ObserveWaitingBoardProps extends Pick<ReplayBoardProps, "handlers" | "links"> {
    readonly animationsOn: boolean;
    readonly countdown: ObserveCountdown;
    readonly confirmingLeave: boolean;
}

/** An observed game's countdown over the empty table, the way out where the board it gives way to has it. */
export function ObserveWaitingBoard(props: ObserveWaitingBoardProps): TemplateResult {
    const { animationsOn, confirmingLeave, countdown, handlers } = props;
    return GameBoard({
        animationsOn,
        debug: false,
        inert: confirmingLeave,
        leave: LeaveButton(leaveControl(handlers)),
        modeWithoutState: countdown.mode,
        overlay: GameStartDisplay(
            observeSeatingDisplay(countdown.players, countdown.mode, countdown.gameType),
            [],
            { controls: ObserveCountdownControls(countdown) },
        ),
        question: confirmingLeave ? leaveQuestion(props, "replay.observe.leave") : undefined,
        state: null,
    });
}
