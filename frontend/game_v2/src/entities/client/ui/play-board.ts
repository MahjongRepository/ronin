import { type InputSetting } from "@ronin/shared/input-setting";
import { type TemplateResult, html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";

import { type NoticeSheetDisplay, type PlayNotice } from "@/entities/client/model/board-notices";
import { type DecisionCountdown } from "@/entities/client/model/countdown";
import {
    countdownAnnouncement,
    expiredSentence,
    moveName,
} from "@/entities/client/model/countdown-text";
import { type DecisionAction } from "@/entities/client/model/decision-controls";
import { SEND_CODE, keyCapLabel } from "@/entities/client/model/letter-keys";
import {
    type OpeningControls,
    type PlayAgainDisplay,
    type PlayDisplay,
    type PlayPanel,
    type SwitchControl,
} from "@/entities/client/model/play-display";
import { type PlayCommand, commandFocusKey, intentCommand } from "@/entities/client/model/play-ui";
import { type ResultControls } from "@/entities/client/model/result-controls";
import {
    type BoardNotice,
    DECISION_ACTION_FOCUS_KEY,
    GAME_END_CONFIRM_FOCUS_KEY,
    GameBoard,
    NewRankCertificate,
    NoticeSheet,
    PANEL_CONTROL_FOCUS_KEY,
    type PanelAction,
    type PanelActionLook,
    PanelKeyCap,
    RESULT_CONFIRM_FOCUS_KEY,
    RiichiStickIcon,
    TablePanelDisplay,
    focusOncePanelShows,
    panelHoldMs,
} from "@/entities/table";
import { Tile, spokenTileName } from "@/entities/tile";
import { type Clock } from "@/shared/clock";
import { rankedWaitUrl } from "@/shared/config";
import { type Locale, type WindScript, formatList, t } from "@/shared/i18n";
import { type SetBoardAppearance, assertNever, focusKeys } from "@/shared/lib";
import { focusOnFirstRender } from "@/shared/ui";

import { ControlsHelp } from "./controls-help";
import { FullscreenButton } from "./fullscreen-button";
import { GameInfo } from "./game-info";
import { GameMenu } from "./game-menu";
import { LeaveButton, type LeaveControlProps } from "./leave-button";
import { playInput } from "./play-input";
import { withSecondsFigure } from "./seconds-figure";
import { FailurePanel, LeaveConfirm } from "./session-panels";
import { StickerPicker } from "./sticker-picker";

/** Where the game's end leads the player: this game's replay, its confirm's way on and all their achievements. */
export interface GameEndLinks {
    readonly achievements: string;
    readonly replay: string;
    readonly confirm: string;
}

export interface PlayBoardProps {
    readonly display: PlayDisplay;
    readonly clock: Clock;
    readonly onCommand: (command: PlayCommand) => void;
    readonly onLanguage: (locale: Locale) => void;
    readonly onWinds: (script: WindScript) => void;
    readonly onBoardAppearance: SetBoardAppearance;
    /** What the page adds to the corner before the settings (the debug log). */
    readonly menuExtra?: TemplateResult;
    readonly links: GameEndLinks;
}

/**
 * Show base time and bank apart (`5 +20`) on turns and calls, marking the bank once it alone drains; 0 once time
 * ran out; none once answered.
 */
function TimerDigits(countdown: DecisionCountdown | null): TemplateResult | typeof nothing {
    if (countdown?.kind === "expired") {
        return html`<span class="decision-controls__countdown decision-controls__countdown--expired">0</span>`;
    }
    if (countdown?.kind !== "running") {
        return nothing;
    }
    const { clock } = countdown;
    if (clock === null) {
        return html`<span class="decision-controls__countdown" title=${t("game.timer.seconds_left")}>${countdown.secondsLeft}</span>`;
    }
    const bankClass = clock.inBank
        ? "decision-controls__bank decision-controls__bank--draining"
        : "decision-controls__bank";
    const title = t(clock.inBank ? "game.timer.bank_seconds_left" : "game.timer.seconds_then_bank");
    return html`<span class="decision-controls__countdown ${clock.inBank ? "decision-controls__countdown--spent" : ""}" title=${title}
            >${clock.baseSeconds}</span
        ><span class=${bankClass} title=${title}>+${clock.bankSeconds}</span>`;
}

/**
 * The timer's slot, fixed in size and place while the decision is answerable: its digits, a quiet 0 once time ran
 * out, their badge left out while there is no time to show.
 */
function DecisionTimer(display: DecisionView): TemplateResult {
    const digits = TimerDigits(display.countdown);
    return html`<div class="decision-timer">
        ${digits === nothing ? nothing : html`<span class="decision-timer__digits">${digits}</span>`}
    </div>`;
}

function kindClass(action: DecisionAction): string {
    return `decision-controls__action--${action.rank} decision-controls__action--${action.kind}`;
}

function ActionFace(action: DecisionAction): TemplateResult {
    if (action.tiles.length === 0) {
        return html`<span class="decision-controls__label">${action.label}</span>`;
    }
    return html`<span class="decision-controls__tiles">${action.tiles.map(
        (face) => html`<span class="decision-controls__tile">${Tile(face, "face")}</span>`,
    )}</span>`;
}

function offerLabel(action: DecisionAction): string {
    if (action.tiles.length === 0) {
        return action.label;
    }
    return `${action.label} ${formatList(action.tiles.map(spokenTileName))}`;
}

function ActionButton(
    action: DecisionAction,
    onCommand: PlayBoardProps["onCommand"],
    input: InputSetting,
): TemplateResult {
    const picked = action.picked ? " decision-controls__action--picked" : "";
    return html`<button
        type="button"
        class="decision-controls__action ${kindClass(action)}${picked}"
        aria-label=${offerLabel(action)}
        aria-keyshortcuts=${action.keyCode === null ? nothing : keyCapLabel(action.keyCode)}
        aria-pressed=${action.pressed === null ? nothing : String(action.pressed)}
        data-focus-key=${focusKeys(commandFocusKey(action.command), DECISION_ACTION_FOCUS_KEY) ?? nothing}
        @click=${() => onCommand(action.command)}
    >
        ${action.kind === "riichi" ? RiichiStickIcon() : nothing}${ActionFace(action)}${input.keyHints ? KeyCap(action) : nothing}
    </button>`;
}

/** A control's key as its cap shows it; none for a control with none. */
function KeyCap(action: DecisionAction): TemplateResult | typeof nothing {
    return action.keyCode === null
        ? nothing
        : html`<span class="decision-controls__key" aria-hidden="true">${keyCapLabel(action.keyCode)}</span>`;
}

/** A control's identity across renders, so a focused one keeps its element when a step opens or closes around it. */
function actionKey(action: DecisionAction): string {
    return JSON.stringify(action.command);
}

/** Which control takes the foreground band beside the timer: the lowest-ranked, unless it is a win. */
function bandAction(actions: readonly DecisionAction[]): DecisionAction | null {
    const last = actions.at(-1);
    return last === undefined || last.rank === "win" ? null : last;
}

/** What the decision's controls draw: its controls, its countdown and where it stands. */
export type DecisionView = Pick<
    PlayDisplay,
    "actions" | "countdown" | "decisionStanding" | "input" | "openWaitId"
>;

/**
 * The decision's controls by the hand, ranked, with the timer's slot after them: a desktop lays them in one row ending
 * at the hand's right end; a phone lays them in one row ending at the hand's thirteenth tile, wrapping what it cannot
 * hold above it, its timer standing apart over the drawn tile.
 * They show with the tile the decision is about (`data-tile-hold`), stay in place while the decision is open or expired, and disappear once answered.
 * Only the countdown's thresholds and its bank are announced.
 */
export function DecisionControls(
    display: DecisionView,
    onCommand: PlayBoardProps["onCommand"],
): TemplateResult | undefined {
    const { actions, countdown, decisionStanding } = display;
    if (decisionStanding === null) {
        return undefined;
    }
    const band = bandAction(actions);
    const upper = band === null ? actions : actions.slice(0, -1);
    return html`<div
        class="decision-controls decision-controls--${decisionStanding}"
        data-upper=${upper.length}
        data-tile-hold=${display.openWaitId ?? nothing}
    >
        <div class="decision-controls__upper">${repeat(upper, actionKey, (action) => ActionButton(action, onCommand, display.input))}</div>
        <div class="decision-controls__band">
            ${band === null ? nothing : ActionButton(band, onCommand, display.input)}${DecisionTimer(display)}
        </div>
        <span class="decision-controls__announce" aria-live="polite">${countdownAnnouncement(countdown)}</span>
    </div>`;
}

/**
 * A play switch: a native button (focus, Enter and Space) with the switch role, shown as its letter, named by its label
 * (hidden but read, and its tooltip), its state told by the chip's fill and a lamp inside the chip under the letter (a
 * filled bar while on, an empty ring while off), never by colour alone.
 */
function SwitchButton(
    control: SwitchControl,
    onCommand: PlayBoardProps["onCommand"],
): TemplateResult {
    return html`<button
        type="button"
        role="switch"
        class="play-switch play-switch--${control.id.replaceAll("_", "-")} ${control.on ? "play-switch--on" : ""}"
        aria-checked=${String(control.on)}
        title=${control.label}
        @click=${() => onCommand(control.command)}
    >
        <span class="play-switch__letter" aria-hidden="true">${control.letter}</span
        ><span class="play-switch__lamp" aria-hidden="true"></span
        ><span class="play-switch__label">${control.label}</span>
    </button>`;
}

/** What each letter stands for, over the switches while the player keeps it open; the keys show which are on. */
function SwitchNames(switches: readonly SwitchControl[]): TemplateResult {
    return html`<ul class="play-switches__names" aria-hidden="true">
        ${switches.map(
            (control) =>
                html`<li>
                    <span class="play-switches__names-letter">${control.letter}</span
                    ><span class="play-switches__names-label">${control.label}</span>
                </li>`,
        )}
    </ul>`;
}

/** The names' toggle: a list of labelled rows while they are hidden, a cross while they show. */
function NamesIcon(shown: boolean): TemplateResult {
    return html`<svg
        class="play-switches__names-icon"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
    >
        <path d=${shown ? "M3.5 3.5l9 9M12.5 3.5l-9 9" : "M2 3.5h1M6 3.5h8M2 8h1M6 8h8M2 12.5h1M6 12.5h8"}></path>
    </svg>`;
}

/**
 * The play switches in their slot on the band as a strip of letters, its last button showing or hiding
 * their names; none while the player may not turn them.
 */
export function PlaySwitches(
    switches: readonly SwitchControl[],
    namesShown: boolean,
    onCommand: PlayBoardProps["onCommand"],
): TemplateResult | undefined {
    if (switches.length === 0) {
        return undefined;
    }
    return html`<div class="play-switches" role="group" aria-label=${t("game.switches.label")}>
        ${repeat(
            switches,
            (control) => control.id,
            (control) => SwitchButton(control, onCommand),
        )}<button
            type="button"
            class="play-switches__names-toggle"
            aria-pressed=${String(namesShown)}
            aria-label=${t("game.switches.names")}
            title=${t(namesShown ? "game.switches.hide_names" : "game.switches.show_names")}
            @click=${() => onCommand({ kind: "toggle_switch_names" })}
        >
            ${NamesIcon(namesShown)}
        </button>
        ${namesShown ? SwitchNames(switches) : nothing}
    </div>`;
}

/** The time left to the round advance, as words on the panel itself, since a touch screen shows no tooltip. */
function ResultTime(countdown: DecisionCountdown | null): TemplateResult | typeof nothing {
    if (countdown?.kind === "running") {
        const text = t("game.countdown.seconds_left", { count: countdown.secondsLeft });
        return html`<span class="round-end-result__countdown"
            >${withSecondsFigure(text, countdown.secondsLeft, "round-end-result__seconds")}</span
        >`;
    }
    if (countdown?.kind === "expired") {
        return html`<span class="round-end-result__countdown round-end-result__countdown--expired"
            >${t("game.timer.time_up")}</span
        >`;
    }
    return nothing;
}

function SendKeyCap(shown: boolean): TemplateResult | typeof nothing {
    return shown ? PanelKeyCap(keyCapLabel(SEND_CODE)) : nothing;
}

/**
 * The round result's controls in its bottom-right corner: its primary button (the next winner's name, then OK), focused as it
 * first shows so Enter or Space presses it, with the time left to the round advance under its label, or, once the seat
 * confirmed, that it waits for the others with the time still
 * counting down. Both stack in one cell, the one not shown kept hidden in place, so confirming never resizes the panel.
 * Only the countdown's thresholds are announced.
 */
function ResultControlsView(
    result: ResultControls | null,
    onCommand: PlayBoardProps["onCommand"],
    keyHints: boolean,
): TemplateResult | undefined {
    if (result === null) {
        return undefined;
    }
    const { action, countdown, waiting } = result;
    const pagesOn = action?.command.kind === "show_result_page";
    const confirm =
        action === null
            ? html`<button
                  type="button"
                  class="round-end-result__confirm round-end-result__ghost"
                  aria-hidden="true"
                  tabindex="-1"
                  disabled
              >
                  <span class="round-end-result__confirm-label">${t("common.ok")}</span>
                  ${ResultTime(countdown)}
              </button>`
            : html`<button
                  type="button"
                  class="round-end-result__confirm"
                  data-focus-key=${focusKeys(PANEL_CONTROL_FOCUS_KEY, RESULT_CONFIRM_FOCUS_KEY) ?? nothing}
                  aria-keyshortcuts="Enter Space"
                  aria-label=${pagesOn ? t("game.result.show_winner", { name: action.label }) : action.label}
                  ${focusOncePanelShows()}
                  @click=${() => onCommand(action.command)}
              >
                  <span class="round-end-result__confirm-label"
                      >${
                          pagesOn
                              ? html`<span class="round-end-result__page-name">${action.label}</span
                                    ><span aria-hidden="true">&rsaquo;</span>`
                              : action.label
                      }</span
                  >
                  ${ResultTime(countdown)}
                  ${SendKeyCap(keyHints)}
              </button>`;
    return html`<span class="round-end-result__controls">
        ${confirm}
        <span
            class=${action === null ? "round-end-result__wait" : "round-end-result__wait round-end-result__ghost"}
            aria-hidden=${action === null ? nothing : "true"}
        >
            ${waiting || action !== null ? html`<span class="round-end-result__waiting">${t("game.result.waiting")}</span>` : nothing}
            ${ResultTime(countdown)}
        </span>
        <span class="round-end-result__announce" aria-live="polite">${countdownAnnouncement(countdown)}</span>
    </span>`;
}

/**
 * The opening screen's OK at the seating's foot, focused as it first shows so Enter or Space presses it, with the
 * seconds the screen still shows under its label, as a round result's confirm counts its time. Once the seat sent its
 * start confirm the same button stays in place, disabled, saying it waits (in short, read out whole), its time still
 * counting. Its label reserves the short waiting label's width (`data-reserve`), so the button never grows when pressed.
 */
function OpeningControlsView(
    opening: OpeningControls | null,
    onCommand: PlayBoardProps["onCommand"],
    keyHints: boolean,
): TemplateResult | undefined {
    if (opening === null || (opening.action === null && !opening.waiting)) {
        return undefined;
    }
    const { action, secondsLeft } = opening;
    const label = action?.label ?? t("game.seating.confirm_waiting");
    return html`<div class="seating__actions">
    <button
      type="button"
      class="seating__action seating__confirm"
      data-focus-key=${PANEL_CONTROL_FOCUS_KEY}
      aria-label=${action?.label ?? t("game.result.waiting")}
      ?disabled=${action === null}
      ${focusOnFirstRender()}
      @click=${() => {
          if (action !== null) {
              onCommand(action.command);
          }
      }}
    >
      <span class="seating__confirm-label" data-reserve=${t("game.seating.confirm_waiting")}><span>${label}</span></span>
      ${secondsLeft === null ? nothing : html`<span class="seating__countdown">${t("game.countdown.seconds_left", { count: secondsLeft })}</span>`}
      ${SendKeyCap(keyHints && action !== null)}
    </button>
  </div>`;
}

function playAgainAction({ gameType, isOpen }: PlayAgainDisplay): PanelAction {
    const label = t("ranked.play_again");
    return isOpen
        ? { href: rankedWaitUrl(gameType), kind: "link", label }
        : { kind: "not_open_yet", label };
}

function confirmLook({ input }: PlayDisplay): Omit<PanelActionLook, "label"> {
    return {
        focusKey: `${PANEL_CONTROL_FOCUS_KEY} ${GAME_END_CONFIRM_FOCUS_KEY}`,
        keyCap: input.keyHints ? keyCapLabel(SEND_CODE) : undefined,
        primary: true,
        takesFocus: true,
    };
}

function leaveGameEndAction(label: string, { display, links }: PlayBoardProps): PanelAction {
    return { ...confirmLook(display), href: links.confirm, kind: "link", label };
}

function confirmGameEndAction(props: PlayBoardProps): PanelAction {
    const { display, onCommand } = props;
    const label = t("common.ok");
    if (display.newRank === null) {
        return leaveGameEndAction(label, props);
    }
    return {
        ...confirmLook(display),
        kind: "button",
        label,
        onClick: () => onCommand(SHOW_NEW_RANK),
    };
}

function gameEndActions(props: PlayBoardProps): PanelAction[] {
    const { display, links } = props;
    const replay: PanelAction = {
        href: links.replay,
        kind: "link",
        label: t("game.end.replay"),
    };
    return [
        ...(display.testPlay ? [] : [replay]),
        ...(display.playAgain === null ? [] : [playAgainAction(display.playAgain)]),
        confirmGameEndAction(props),
    ];
}

const CLOSE_NOTICE: PlayCommand = { kind: "close_notice" };
const TOGGLE_SETTINGS: PlayCommand = { kind: "toggle_settings" };
const CLOSE_SETTINGS: PlayCommand = { kind: "close_settings" };
const TOGGLE_SOUND: PlayCommand = { kind: "toggle_sound" };
const TOGGLE_ANIMATIONS: PlayCommand = { kind: "toggle_animations" };
const TOGGLE_STICKERS_ON: PlayCommand = { kind: "toggle_stickers_on" };
const SHOW_CONTROLS: PlayCommand = { kind: "show_controls" };
const SHOW_NEW_RANK: PlayCommand = { kind: "show_new_rank" };
const SHOW_GAME_INFO: PlayCommand = { kind: "show_game_info" };
const TOGGLE_STICKERS: PlayCommand = { kind: "toggle_stickers" };

/** What goes on beneath a notice's sheet: play, and the decision or round confirm the player owes with its seconds. */
function sheetNoteText(countdown: NoticeSheetDisplay["countdown"]): TemplateResult | string {
    if (countdown?.kind === "running") {
        const key =
            countdown.clock?.inBank === true
                ? "game.sheet.note_owed_bank_seconds"
                : "game.sheet.note_owed_seconds";
        const text = t(key, { count: countdown.secondsLeft, move: moveName(countdown.move) });
        return withSecondsFigure(text, countdown.secondsLeft, "notice-sheet__seconds");
    }
    if (countdown?.kind === "expired") {
        return t("game.sheet.note_expired", { expired: expiredSentence(countdown.move) });
    }
    return t("game.sheet.note");
}

function SheetNote(countdown: NoticeSheetDisplay["countdown"]): TemplateResult {
    return html`<p class="notice-sheet__note">${sheetNoteText(countdown)}</p>
        <span class="notice-sheet__announce" aria-live="polite">${countdownAnnouncement(countdown)}</span>`;
}

/** The panel the display put over the board, drawn with its controls. */
function OverlayPanel(
    panel: Exclude<PlayPanel, { kind: "leave" }>,
    props: PlayBoardProps,
): TemplateResult {
    const { display, links, onCommand } = props;
    switch (panel.kind) {
        case "failure": {
            return FailurePanel(panel.failure, onCommand);
        }
        case "controls": {
            return ControlsHelp(panel.input, onCommand);
        }
        case "game_info": {
            return GameInfo(panel, onCommand);
        }
        case "notice_sheet": {
            const { countdown, notices, opener } = panel.sheet;
            return NoticeSheet({
                note: SheetNote(countdown),
                notices: notices.map((notice) => boardNotice(notice, onCommand)),
                onClose: () => onCommand(CLOSE_NOTICE),
                openerId: opener,
            });
        }
        case "new_rank": {
            return NewRankCertificate(
                panel.newRank,
                new Date(props.clock.now()),
                leaveGameEndAction(t("ranked.certificate.continue"), props),
            );
        }
        case "seating":
        case "result":
        case "game_end": {
            return TablePanelDisplay(panel, {
                animationsOn: display.animationsOn,
                endActions: gameEndActions(props),
                endGains: {
                    rank: display.gameEndRank,
                    unlocks: { allHref: links.achievements, unlocked: display.unlocked },
                },
                onPage: (page) => onCommand({ kind: "show_result_page", page }),
                resultControls: ResultControlsView(
                    display.result,
                    onCommand,
                    display.input.keyHints,
                ),
                seatingControls: OpeningControlsView(
                    display.opening,
                    onCommand,
                    display.input.keyHints,
                ),
            });
        }
        default: {
            return assertNever(panel);
        }
    }
}

/** A notice as the board draws it: found by its kind, opened whole by "Show all". */
function boardNotice(notice: PlayNotice, onCommand: PlayBoardProps["onCommand"]): BoardNotice {
    const { action, brief, kind, text, tone } = notice;
    const shown = {
        ...(brief === undefined ? {} : { brief }),
        id: kind,
        onShowAll: () => onCommand({ kind: "show_notice", notice: kind }),
        text,
        tone,
    };
    if (action === undefined) {
        return shown;
    }
    return { ...shown, action: { label: action.label, onClick: () => onCommand(action.command) } };
}

/**
 * The live board: the table from the viewer's seat with its decision's controls in their place, its notices over the
 * table, and a panel over it: an end that blocks the board, the leave question, or the table's own, a round's result
 * at the page the display picked with its controls, or the game's last result over the game's end until the player
 * dismisses it. A press on one of the viewer's tiles sends the intent the display gives it (`playInput` holds a
 * finger's first tap on a discard back to lift the tile), and a tile with none sends nothing; turning the result's page is a command too. While an end, the leave question or a notice's sheet blocks
 * the board, the board under it is inert. Each new showing of calls is read out once. A seated player's sticker
 * button stands in its corner.
 */
export function PlayBoard(props: PlayBoardProps): TemplateResult {
    const { clock, display, menuExtra, onCommand, onLanguage, onBoardAppearance, onWinds } = props;
    const { overlay } = display;
    const inert = overlay?.blocksBoard ?? false;
    function onTile(tileId: number): void {
        const intent = display.tileIntents.get(tileId);
        if (intent !== undefined) {
            onCommand({ intent, kind: "intent" });
        }
    }
    const opened = overlay?.panel ?? null;
    const panel = opened?.kind === "leave" ? display.coveredPanel : opened;
    const leave: LeaveControlProps = {
        asks: display.leave.command.kind === "ask_leave",
        label: t("game.settings.leave"),
        onLeave: () => onCommand(display.leave.command),
    };
    const onShowGameInfo = display.offersGameInfo ? () => onCommand(SHOW_GAME_INFO) : undefined;
    return GameBoard({
        actions: DecisionControls(display, onCommand),
        animationsOn: display.animationsOn,
        callouts: display.callouts,
        debug: false,
        decisionCapacity: display.decisionCapacity,
        doraPress:
            onShowGameInfo === undefined
                ? undefined
                : { onPress: onShowGameInfo, opens: t("game.info.title") },
        fullscreen:
            display.fullscreenOffer === null
                ? undefined
                : FullscreenButton(display.fullscreenOffer, onCommand),
        furiten: display.showsFuritenMark,
        hints: display.hints,
        inert,
        input: playInput(display, onCommand, clock),
        leave: LeaveButton(leave),
        localHand: { onTile, tileAction: display.tileAction },
        menu: GameMenu({
            alert: display.cogAlert,
            animationsOn: display.animationsOn,
            backdrop: false,
            extra: menuExtra,
            input: {
                onChange: (input) => onCommand({ input, kind: "set_input" }),
                setting: display.input,
            },
            keepAutoWin: {
                on: display.keepAutoWin,
                onToggle: () => onCommand(intentCommand({ type: "toggle_keep_auto_win" })),
            },
            leave,
            onBoardAppearance,
            onClose: () => onCommand(CLOSE_SETTINGS),
            onLanguage,
            onSelectTab: (tab) => onCommand({ kind: "select_settings_tab", tab }),
            onShowControls: () => onCommand(SHOW_CONTROLS),
            onShowGameInfo,
            onToggleAnimations: () => onCommand(TOGGLE_ANIMATIONS),
            onToggleOpen: () => onCommand(TOGGLE_SETTINGS),
            onToggleSound: () => onCommand(TOGGLE_SOUND),
            onVolumeSample: () => onCommand({ kind: "play_volume_sample" }),
            onWinds,
            open: display.settingsOpen,
            roundTrip: display.roundTrip,
            soundOn: display.soundOn,
            status: display.status,
            stickers: {
                on: display.stickersOn,
                onToggle: () => onCommand(TOGGLE_STICKERS_ON),
            },
            tab: display.settingsTab,
        }),
        motion: display.motion,
        motionPreview: display.motionPreview,
        notices: display.notices.map((notice) => boardNotice(notice, onCommand)),
        overlay: panel === null ? undefined : OverlayPanel(panel, props),
        overlayHoldMs: panel?.kind === "result" ? panelHoldMs(panel) : null,
        panelFade: display.panelFade,
        question: opened?.kind === "leave" ? LeaveConfirm(display.testPlay, onCommand) : undefined,
        state: display.board,
        stickerMutes: {
            onToggle: (seat) => onCommand(intentCommand({ seat, type: "toggle_sticker_mute" })),
            onToggleMenu: (seat) => onCommand({ kind: "toggle_plate_menu", seat }),
            seats: display.stickerMutes,
        },
        stickerPicker:
            display.stickerPicker === null
                ? undefined
                : StickerPicker({
                      display: display.stickerPicker,
                      onSend: (sticker) =>
                          onCommand(intentCommand({ sticker, type: "send_sticker" })),
                      onToggleOpen: () => onCommand(TOGGLE_STICKERS),
                  }),
        stickers: display.stickers,
        switches: PlaySwitches(display.switches, display.switchNames, onCommand),
        tileCounts: display.tileCounts,
        waits: display.waits,
    });
}
