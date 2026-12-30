import { reportBrowserError } from "@ronin/shared/browser-errors";
import { nothing, render } from "lit-html";

import "@/styles/replay-page.scss";
import { createRef } from "lit-html/directives/ref.js";

import {
    type AutoWinSetting,
    type GameSound,
    type InputSetting,
    type MotionSetting,
    type StickerSetting,
} from "@/entities/client";
import {
    CURRENT_ROUND_FOCUS_KEY,
    type CopySubject,
    type ObserveOpening,
    type PressPoint,
    ROUND_LIST_REASON_FOCUS_KEY,
    ROUND_LIST_TOGGLE_FOCUS_KEY,
    type ReplayFocusTarget,
    type ReplayLinks,
    type ReplayOpening,
    type ReplayPageEffect,
    type ReplayPageInput,
    type ReplayPageStep,
    type ReplayPrefsStore,
    type ReplayScreen,
    SEATING_START_FOCUS_KEY,
    type StepDirection,
    TOOLS_FIRST_FOCUS_KEY,
    TOOLS_TOGGLE_FOCUS_KEY,
    TOOLS_TOGGLE_SELECTOR,
    WALL_CLOSE_FOCUS_KEY,
    WALL_PANEL_SELECTOR,
    asksToLeave,
    canStep,
    pendingSoundsAfter,
    replayAddressSearch,
    replayPageDeadline,
    screensDrawAlike,
    showsHand,
    stepReplayPage,
} from "@/entities/replay";
import { DORA_FOCUS_KEY, type ReplayLineError, followCallGathers } from "@/entities/table";
import {
    type LoadReplay,
    type ReplayFetch,
    isAbortError,
    loadReplayUntilFound,
} from "@/shared/api";
import { type Clock } from "@/shared/clock";
import { type Locale, type WindScript } from "@/shared/i18n";
import {
    type BoardAppearanceChange,
    type DeadlineTimer,
    type LocalStore,
    type SetBoardAppearance,
    type ShortcutKeys,
    type ThrottledWriter,
    assertNever,
    createDeadlineTimer,
    createThrottledWriter,
    focusByKey,
} from "@/shared/lib";
import { type ObserveAnswer } from "@/shared/protocol";
import { type OpenObserve } from "@/shared/websocket";
import { LandingClacks, discardLandingOf } from "@/views/landing-clacks";
import {
    HOLD_EVENTS,
    type PagePress,
    boardWheel,
    bottomHandTileId,
    holdInput,
    isCopyKey,
    isEscapeKey,
    isOutsideRoundList,
    isOutsideTools,
    isOutsideWall,
    isTableClick,
    keyCommand,
    pagePress,
    pressedStepButton,
    stepKeyDirection,
} from "@/views/replay-input";
import {
    type ReplayChrome,
    type ReplayHandlers,
    brokenTemplate,
    replayTemplate,
} from "@/views/replay-screens";

/** The page's address, which the view reads once and keeps on the position it shows. */
export interface ReplayLocation {
    /** The page's query as it opened, `?` and all, or empty. */
    readonly search: string;
    /** Replace the page's history entry with this query, keeping its path and hash. */
    readonly replaceSearch: (search: string) => void;
    /** Call `listener` whenever the page is hidden or left; returns its removal. */
    readonly onPageHide: (listener: () => void) => () => void;
}

/** Where the page's replay comes from: a saved game's file, or a game being played, watched behind the table. */
export type ReplayViewSource =
    | { readonly kind: "archive"; readonly loadReplay: LoadReplay }
    | { readonly kind: "observe"; readonly openObserve: OpenObserve };

export interface ReplayViewDeps {
    readonly source: ReplayViewSource;
    readonly clock: Clock;
    readonly location: ReplayLocation;
    readonly links: ReplayLinks;
    /** Whose shortcut names the page shows: Apple's ⌘ or the others' Ctrl. */
    readonly shortcuts: ShortcutKeys;
    /** The reader's own settings: whether the other hands hide. */
    readonly prefs: ReplayPrefsStore;
    /** The game's sounds, which a step on plays while the setting the live game shares keeps them on. */
    readonly sound: GameSound;
    /** Whether the board animates, a setting the live game shares. */
    readonly motionSetting: LocalStore<MotionSetting>;
    readonly stickerSetting: LocalStore<StickerSetting>;
    readonly inputSetting: LocalStore<InputSetting>;
    readonly autoWinSetting: LocalStore<AutoWinSetting>;
    readonly setLanguage: (locale: Locale) => void;
    readonly setWinds: (script: WindScript) => void;
    readonly setBoardAppearance: SetBoardAppearance;
    /** Put `text` on the clipboard; rejects where the browser refuses it. */
    readonly copyText: (text: string) => Promise<void>;
    /** Open `url` in a new tab. */
    readonly openUrl: (url: string) => void;
    /** Open on the round list, as a storybook state shows it; closed when omitted. */
    readonly roundListOpen?: boolean;
    /** Open with autoplay running, as a storybook state shows it; paused when omitted. */
    readonly autoplay?: boolean;
}

/**
 * The fewest milliseconds between two writes of the address bar: Safari refuses more than 100 history writes in 30
 * seconds, which a held key or autoplay would reach. A move within it is written once it has passed.
 */
export const REPLAY_URL_WRITE_INTERVAL_MS = 500;

/** The focus key of each target but the root; the current round scrolls into view, the others stay where they are. */
const FOCUS_KEYS: Readonly<Record<Exclude<ReplayFocusTarget, "root">, string>> = {
    current_round: CURRENT_ROUND_FOCUS_KEY,
    dora: DORA_FOCUS_KEY,
    round_list_reason: ROUND_LIST_REASON_FOCUS_KEY,
    round_list_toggle: ROUND_LIST_TOGGLE_FOCUS_KEY,
    start: SEATING_START_FOCUS_KEY,
    tools: TOOLS_FIRST_FOCUS_KEY,
    tools_toggle: TOOLS_TOGGLE_FOCUS_KEY,
    wall_close: WALL_CLOSE_FOCUS_KEY,
};

function damageOf(screen: ReplayScreen): ReplayLineError | null {
    if (screen.kind === "loaded") {
        return screen.replay.damage;
    }
    if (screen.kind !== "failed") {
        return null;
    }
    const { failure } = screen;
    if (failure.kind === "incomplete_record") {
        return { detail: "incomplete", lineNumber: failure.record };
    }
    return failure.kind === "no_deal" ? failure.damage : null;
}

function logReadFailure(screen: ReplayScreen, before: ReplayScreen): void {
    const damage = damageOf(screen);
    if (damage !== null && damage.lineNumber !== damageOf(before)?.lineNumber) {
        const place = `Record ${damage.lineNumber}: ${damage.detail}`;
        console.error("The replay is damaged:", place);
        reportBrowserError("replay_damaged", place);
    }
    if (screen.kind === "failed" && screen.failure.kind === "invalid_record") {
        console.error("The replay could not be read:", screen.failure.cause);
        reportBrowserError("replay_unreadable", screen.failure.cause);
    }
}

/** Whether `element` is drawn: a control the board's stylesheet hides (an option under a small board's panel) is not. */
function isShown(element: HTMLElement): boolean {
    return typeof element.checkVisibility !== "function" || element.checkVisibility();
}

/**
 * The replay viewer for one mount: it loads the replay through its source, a saved game's `loadReplay` (asking again
 * while the server has not stored it yet) or an observed game's `openObserve` (opened again whenever the page's
 * screen says so, one stream at a time), steps the page's reducer (`stepReplayPage`) with every input stamped with the
 * clock's time, renders the screen it returns into its host and runs the effects it asks for: the address kept on the
 * position shown, a step's sounds played, the reader's settings saved and the focus moved. It keeps one timer armed to the screen's deadline
 * (autoplay's next move, a held button's next repeat), which comes back as a tick. Its input is its own: the keys
 * reach it only while focus is inside its focusable root, which it focuses on mount unless something else holds
 * focus, and an outside click closes only its own round list. A throw in a step or a render says the replay cannot be
 * shown, its error on the console. Disposing aborts the load and its retries or the observe stream, cancels
 * every timer, drops an address write still waiting, removes its listeners and clears its host; a load that settles afterwards renders nothing.
 */
class ReplayViewController {
    private readonly host: HTMLElement;
    private readonly deps: ReplayViewDeps;
    private readonly chrome: ReplayChrome;
    private readonly gameId: string;
    private readonly addressWriter: ThrottledWriter<string>;
    private readonly removePageHide: () => void;
    private abort = new AbortController();
    private closeObserve: () => void = () => {};
    private screen: ReplayScreen = { kind: "loading", waiting: false };
    private disposed = false;
    /** The failed screen could not be drawn either, so the page shows the bare notice and draws nothing more. */
    private broken = false;
    private readonly timer: DeadlineTimer;
    private readonly clacks: LandingClacks;
    private readonly stopCallGathers: () => void;
    /** The step button a hold follows, whose pointer events the view listens to while the screen holds it. */
    private held: { readonly button: HTMLElement; readonly pointerId: number } | null = null;
    private touched = false;
    /** The pointer's press until its click has run; null for a click the keyboard makes. */
    private pagePress: PagePress | null = null;

    private readonly handlers: ReplayHandlers = {
        analyzeHand: () => this.dispatch({ kind: "analyze_hand" }),
        askLeave: () => this.dispatch({ kind: "ask_leave" }),
        cancelLeave: () => this.dispatch({ kind: "cancel_leave" }),
        click: (event) => this.onClick(event),
        closeRoundList: () => this.dispatch({ kind: "close_round_list" }),
        closeSettings: () => this.dispatch({ kind: "close_settings" }),
        closeTools: () => this.dispatch({ kind: "close_tools" }),
        closeWall: () => this.dispatch({ kind: "close_wall" }),
        copyHand: () => this.dispatch({ kind: "copy_hand" }),
        copyWall: () => this.dispatch({ kind: "copy_wall" }),
        focusout: (event) => this.onFocusout(event),
        hover: (event) => this.onHover(event),
        keydown: (event) => this.onKeydown(event),
        keyup: (event) => this.onKeyup(event),
        move: (cursor) => this.dispatch({ cursor, kind: "move" }),
        nextView: () => this.dispatch({ command: "view", kind: "key", repeat: false }),
        passResult: () => this.dispatch({ kind: "result_ok", point: this.pressPoint() }),
        playVolumeSample: () => this.clacks.playVolumeSample(),
        pointerdown: (event) => {
            this.pagePress = pagePress(event);
        },
        pointerup: (event) => {
            this.touched = event.pointerType === "touch";
        },
        retry: () => this.startLoad(),
        root: createRef<HTMLElement>(),
        selectRound: (cursor) => this.dispatch({ cursor, kind: "select_round" }),
        selectSettingsTab: (tab) => this.dispatch({ kind: "select_settings_tab", tab }),
        setBoardAppearance: (change) => this.changeBoardAppearance(change),
        setInput: (input) => this.dispatch({ input, kind: "set_input" }),
        setLanguage: (locale) => this.changeLanguage(locale),
        setWinds: (script) => this.changeWinds(script),
        showResultPage: (page) =>
            this.dispatch({ kind: "result_page", page, point: this.pressPoint() }),
        start: () => this.dispatch({ kind: "start" }),
        stepClick: (direction) => this.dispatch({ direction, kind: "step_click" }),
        stepPress: (direction, event) => this.onStepPress(direction, event),
        toggleAnimations: () => this.dispatch({ kind: "toggle_animations" }),
        toggleControls: () => this.dispatch({ kind: "toggle_controls" }),
        toggleHands: () => this.dispatch({ kind: "toggle_hands" }),
        toggleHints: () => this.dispatch({ kind: "toggle_hints" }),
        toggleKeepAutoWin: () => this.dispatch({ kind: "toggle_keep_auto_win" }),
        togglePlay: () => this.dispatch({ kind: "toggle_play" }),
        toggleRonpai: () => this.dispatch({ kind: "toggle_ronpai" }),
        toggleRoundList: () => this.dispatch({ kind: "toggle_round_list" }),
        toggleRoundListReason: () => this.dispatch({ kind: "open_round_list_reason" }),
        toggleSettings: () => this.dispatch({ kind: "toggle_settings" }),
        toggleSound: () => this.dispatch({ kind: "toggle_sound" }),
        toggleStickers: () => this.dispatch({ kind: "toggle_stickers_on" }),
        toggleTools: () => this.dispatch({ kind: "toggle_tools" }),
        toggleTsumogiri: () => this.dispatch({ kind: "toggle_tsumogiri" }),
        toggleWall: (opener) => this.dispatch({ kind: "toggle_wall", opener }),
        unhover: () => this.dispatch({ kind: "hover_tile", tileId: null }),
        viewPosition: (position) => this.dispatch({ kind: "view_position", position }),
        viewSeat: (seat) => this.dispatch({ kind: "view_seat", seat }),
        wheel: { handleEvent: (event) => this.onWheel(event), passive: false },
    };

    constructor(host: HTMLElement, gameId: string, deps: ReplayViewDeps) {
        this.host = host;
        this.deps = deps;
        this.chrome = {
            animationsOn: deps.motionSetting.load().animations,
            links: deps.links,
            shortcuts: deps.shortcuts,
        };
        this.gameId = gameId;
        this.timer = createDeadlineTimer(deps.clock, (at) =>
            this.guard(() => this.apply(stepReplayPage(this.screen, { at, kind: "tick" }))),
        );
        this.clacks = new LandingClacks(deps.clock, deps.sound);
        this.stopCallGathers = followCallGathers(host, (gather) =>
            this.clacks.followGather(gather),
        );
        this.addressWriter = createThrottledWriter(
            deps.clock,
            REPLAY_URL_WRITE_INTERVAL_MS,
            deps.location.replaceSearch,
        );
        this.removePageHide = deps.location.onPageHide(() => this.onPageHide());
        host.ownerDocument.addEventListener("click", this.onClickOutside);
        this.open();
    }

    /** Show the loading screen, take the focus where nothing else holds it and start the load. */
    private open(): void {
        this.show(this.screen);
        this.focusRootUnlessFocusIsElsewhere();
        this.startLoad();
    }

    dispose(): void {
        this.disposed = true;
        this.stopCallGathers();
        this.timer.disarm();
        this.clacks.cancel();
        this.releaseHold();
        this.host.ownerDocument.removeEventListener("click", this.onClickOutside);
        this.removePageHide();
        this.addressWriter.cancel();
        this.abort.abort();
        this.closeObserve();
        render(nothing, this.host);
    }

    private changeLanguage(locale: Locale): void {
        this.deps.setLanguage(locale);
        this.guard(() => this.show(this.screen));
    }

    private changeWinds(script: WindScript): void {
        this.deps.setWinds(script);
        this.guard(() => this.show(this.screen));
    }

    private changeBoardAppearance(change: BoardAppearanceChange): void {
        this.deps.setBoardAppearance(change);
        this.guard(() => this.show(this.screen));
    }

    private readonly onClickOutside = (event: MouseEvent): void => {
        if (isOutsideRoundList(event, this.host)) {
            this.dispatch({ kind: "dismiss_round_list" });
        }
        if (isOutsideTools(event, this.host)) {
            this.dispatch({ kind: "dismiss_tools" });
        }
        const press = this.pagePress;
        this.pagePress = null;
        if (isOutsideWall(event, press)) {
            this.dispatch({ kind: "dismiss_wall" });
        }
    };

    private onHover(event: PointerEvent): void {
        if (event.pointerType === "mouse") {
            this.dispatch({ kind: "hover_tile", tileId: bottomHandTileId(event) });
        }
    }

    private pressPoint(): PressPoint | null {
        return this.pagePress?.point ?? null;
    }

    private onClick(event: MouseEvent): void {
        const press = this.pagePress;
        if (press !== null && isTableClick(event, press)) {
            this.dispatch({ kind: "table_click", point: press.point });
        } else if (this.touched) {
            this.dispatch({ kind: "tap_tile", tileId: bottomHandTileId(event) });
        }
    }

    private readonly onHoldEvent = (event: Event): void => {
        const input = this.held === null ? null : holdInput(event, this.held.button);
        if (input !== null) {
            this.dispatch(input);
        }
    };

    private dispatch(input: ReplayPageInput): void {
        this.guard(() => this.step(input));
    }

    private step(input: ReplayPageInput): void {
        this.apply(stepReplayPage(this.screen, { ...input, at: this.deps.clock.now() }));
    }

    /**
     * Run what an input, a timer or a load asks of the page: a throw in any of it says the replay cannot be shown,
     * rather than leaving the page on a stop it could not draw; nothing runs after dispose.
     */
    private guard(action: () => void): void {
        if (this.disposed || this.broken) {
            return;
        }
        try {
            action();
        } catch (error: unknown) {
            this.fail(error);
        }
    }

    /**
     * Take a step of the page: draw its screen where what it draws changed (a wheel's gesture or a dropped click alone
     * changes nothing drawn), run its effects, follow its hold and arm its deadline.
     */
    private apply({ effects, screen }: ReplayPageStep): void {
        this.followClacks(screen);
        if (screensDrawAlike(this.screen, screen)) {
            this.screen = screen;
        } else {
            this.show(screen);
        }
        if (screen.kind === "failed" || screen.kind === "observe_gone") {
            this.closeObserve();
        }
        for (const effect of effects) {
            this.runEffect(effect);
        }
        if (this.screen.kind !== "loaded" || this.screen.hold === null) {
            this.releaseHold();
        }
        this.armDeadline();
    }

    private followClacks(next: ReplayScreen): void {
        const pending = pendingSoundsAfter(this.screen, next);
        switch (pending) {
            case "land": {
                return this.clacks.landNow();
            }
            case "drop": {
                return this.clacks.cancel();
            }
            case "keep": {
                return;
            }
            default: {
                return assertNever(pending);
            }
        }
    }

    /**
     * Say the replay cannot be shown after a throw, the error on the console; where drawing that throws too, show a
     * bare notice with the ways back that draws nothing of the replay.
     */
    private fail(error: unknown): void {
        console.error("The replay could not be shown:", error);
        reportBrowserError("replay_failed", error);
        try {
            const at = this.deps.clock.now();
            this.apply(stepReplayPage(this.screen, { at, kind: "show_failed" }));
        } catch (drawError: unknown) {
            this.showBroken(drawError);
        }
    }

    /** Give up drawing the replay for good: the bare notice with the ways back, no timer armed and no hold followed. */
    private showBroken(drawError: unknown): void {
        console.error("The failed replay page could not be drawn:", drawError);
        reportBrowserError("replay_draw_failed", drawError);
        this.broken = true;
        this.timer.disarm();
        this.releaseHold();
        this.abort.abort();
        this.closeObserve();
        this.addressWriter.cancel();
        render(brokenTemplate(this.deps.links), this.host);
    }

    private runEffect(effect: ReplayPageEffect): void {
        switch (effect.kind) {
            case "write_address": {
                this.writeAddress();
                return;
            }
            case "play_sounds": {
                this.clacks.play(effect.cues, discardLandingOf(this.motionEffective()));
                return;
            }
            case "save_prefs":
            case "save_sound":
            case "save_animations":
            case "save_stickers":
            case "save_input":
            case "save_keep_auto_win": {
                this.saveSetting(effect);
                return;
            }
            case "focus": {
                this.focus(effect.target);
                return;
            }
            case "copy_text": {
                void this.copyText(effect);
                return;
            }
            case "open_url": {
                this.deps.openUrl(effect.url);
                return;
            }
            case "open_observe": {
                this.openObserve(effect.from);
                return;
            }
            default: {
                assertNever(effect);
            }
        }
    }

    /** Put the text on the clipboard, then say whether it went through; a refusal's cause goes to the console. */
    private async copyText({
        subject,
        text,
    }: {
        readonly subject: CopySubject;
        readonly text: string;
    }): Promise<void> {
        try {
            await this.deps.copyText(text);
        } catch (error: unknown) {
            console.error(`The ${subject} could not be copied:`, error);
            this.dispatch({ kind: "text_copy", outcome: "failed", subject });
            return;
        }
        this.dispatch({ kind: "text_copy", outcome: "copied", subject });
    }

    private saveSetting(
        effect: Extract<
            ReplayPageEffect,
            {
                kind:
                    | "save_prefs"
                    | "save_sound"
                    | "save_animations"
                    | "save_stickers"
                    | "save_input"
                    | "save_keep_auto_win";
            }
        >,
    ): void {
        if (effect.kind === "save_prefs") {
            this.deps.prefs.save(effect.prefs);
            return;
        }
        if (effect.kind === "save_sound") {
            this.deps.sound.setting.save({ sound_on: effect.soundOn });
            return;
        }
        if (effect.kind === "save_stickers") {
            this.deps.stickerSetting.save({ stickers: effect.stickersOn });
            return;
        }
        if (effect.kind === "save_input") {
            this.deps.inputSetting.save(effect.input);
            return;
        }
        if (effect.kind === "save_keep_auto_win") {
            this.deps.autoWinSetting.save({ keepBetweenRounds: effect.keep });
            return;
        }
        this.deps.motionSetting.save({ animations: effect.animationsOn });
    }

    private motionEffective(): boolean {
        return this.screen.kind === "loaded" && this.screen.animationsOn;
    }

    /** Keep one timer armed to the screen's deadline, unless it is the one already armed. */
    private armDeadline(): void {
        this.timer.arm(replayPageDeadline(this.screen));
    }

    private onPageHide(): void {
        this.guard(() => {
            this.addressWriter.flush();
            this.step({ kind: "page_hide" });
        });
    }

    private focusRootUnlessFocusIsElsewhere(): void {
        const { activeElement, body } = this.host.ownerDocument;
        if (activeElement === null || activeElement === body) {
            this.focus("root");
        }
    }

    private focus(target: ReplayFocusTarget): void {
        if (target === "root") {
            this.handlers.root.value?.focus({ preventScroll: true });
            return;
        }
        const toolsToggle = this.host.querySelector<HTMLElement>(TOOLS_TOGGLE_SELECTOR);
        const toolsHidden =
            target === "tools_toggle" && toolsToggle !== null && !isShown(toolsToggle);
        focusByKey(this.host, FOCUS_KEYS[toolsHidden ? "dora" : target], {
            preventScroll: target !== "current_round",
        });
    }

    /**
     * A key the page takes, prevented while a replay shows: Enter and Space on a step button are prevented, so the
     * button's own click never repeats the step the key took. Escape takes back the leave question, or
     * else closes the settings menu, or else the wall's panel, wherever the focus is.
     */
    private onKeydown(event: KeyboardEvent): void {
        this.pagePress = null;
        if (isCopyKey(event)) {
            this.onCopyKey(event);
            return;
        }
        if (isEscapeKey(event)) {
            this.closeOnEscape(event);
        }
        const command = keyCommand(event);
        if (command !== null && this.screen.kind === "loaded") {
            event.preventDefault();
        }
        this.dispatch({ command, kind: "key", repeat: event.repeat });
    }

    private closeOnEscape(event: KeyboardEvent): void {
        if (asksToLeave(this.screen)) {
            event.preventDefault();
            this.dispatch({ kind: "cancel_leave" });
        } else if (this.screen.kind === "loaded" && this.screen.settingsOpen) {
            event.preventDefault();
            this.dispatch({ kind: "close_settings" });
        } else if (this.host.querySelector(WALL_PANEL_SELECTOR) !== null) {
            event.preventDefault();
            this.dispatch({ kind: "close_wall" });
        }
    }

    /** Ctrl+C or Cmd+C copies the hand shown, unless text is selected, which the browser copies as ever. */
    private onCopyKey(event: KeyboardEvent): void {
        const selection = this.host.ownerDocument.getSelection();
        if ((selection !== null && !selection.isCollapsed) || !showsHand(this.screen)) {
            return;
        }
        event.preventDefault();
        this.dispatch({ kind: "copy_hand" });
    }

    /** Space's release on a step button, which would click it where the press's prevention did not hold. */
    private onKeyup(event: KeyboardEvent): void {
        if (stepKeyDirection(event) !== null) {
            event.preventDefault();
        }
    }

    /** The wheel steps only over the board and only where a step goes; anywhere else it scrolls. */
    private onWheel(event: WheelEvent): void {
        const wheel = boardWheel(event);
        if (wheel === null || !canStep(this.screen, wheel.direction)) {
            return;
        }
        event.preventDefault();
        this.dispatch({ deltaPx: wheel.deltaPx, kind: "wheel" });
    }

    /** A pointer's press of a step button; a press that starts a hold captures the pointer and follows it. */
    private onStepPress(direction: StepDirection, event: PointerEvent): void {
        this.guard(() => this.press(direction, event));
    }

    private press(direction: StepDirection, event: PointerEvent): void {
        const button = pressedStepButton(event);
        this.step({ direction, kind: "step_press", primary: button !== null });
        if (button === null || this.screen.kind !== "loaded" || this.screen.hold === null) {
            return;
        }
        this.releaseHold();
        if (event.isTrusted) {
            button.setPointerCapture(event.pointerId);
        }
        this.held = { button, pointerId: event.pointerId };
        for (const type of HOLD_EVENTS) {
            button.addEventListener(type, this.onHoldEvent);
        }
    }

    /** Stop following the held button; one hidden meanwhile gives up the pointer, whose release would still click it. */
    private releaseHold(): void {
        if (this.held === null) {
            return;
        }
        const { button, pointerId } = this.held;
        this.held = null;
        for (const type of HOLD_EVENTS) {
            button.removeEventListener(type, this.onHoldEvent);
        }
        if (!isShown(button) && button.hasPointerCapture(pointerId)) {
            button.releasePointerCapture(pointerId);
        }
    }

    /**
     * A resize may hide the control in use, as the controls' row returns hidden to a widened board: the focus it loses
     * goes back to the page's root, so the keys go on, and a step held on it ends.
     */
    private onFocusout(event: FocusEvent): void {
        const { relatedTarget, target } = event;
        if (
            relatedTarget !== null ||
            !(target instanceof HTMLElement) ||
            !target.isConnected ||
            isShown(target)
        ) {
            return;
        }
        this.focus("root");
        if (this.held !== null && !isShown(this.held.button)) {
            this.dispatch({ cancelled: true, kind: "hold_end" });
        }
    }

    private startLoad(): void {
        this.abort.abort();
        this.closeObserve();
        this.abort = new AbortController();
        const { source } = this.deps;
        if (source.kind === "observe") {
            this.dispatch({ kind: "observe_started" });
            return;
        }
        this.dispatch({ kind: "load_started" });
        void this.load(source.loadReplay, this.abort.signal);
    }

    private async load(loadReplay: LoadReplay, signal: AbortSignal): Promise<void> {
        const fetched = await this.fetchReplay(loadReplay, signal);
        if (fetched !== null) {
            this.guard(() => this.apply(this.readFetched(fetched)));
        }
    }

    /** Open the observe stream from `from`, closing the one open before it. */
    private openObserve(from: number): void {
        const { source } = this.deps;
        if (source.kind !== "observe") {
            return;
        }
        this.closeObserve();
        this.closeObserve = source.openObserve(this.gameId, from, {
            onAnswer: (answer) => this.guard(() => this.apply(this.readObserved(answer))),
            onLost: (gone) => this.dispatch({ gone, kind: "observe_lost" }),
        });
    }

    /** The page after an observe message, a read that failed on a damaged record logged as the archive's is. */
    private readObserved(answer: ObserveAnswer): ReplayPageStep {
        const step = stepReplayPage(this.screen, {
            answer,
            at: this.deps.clock.now(),
            kind: "observe_answered",
            opening: this.observeOpening(),
        });
        logReadFailure(step.screen, this.screen);
        return step;
    }

    private observeOpening(): ObserveOpening {
        return {
            animationsOn: this.deps.motionSetting.load().animations,
            input: this.deps.inputSetting.load(),
            keepAutoWin: this.deps.autoWinSetting.load().keepBetweenRounds,
            prefs: this.deps.prefs.load(),
            roundListOpen: this.deps.roundListOpen ?? false,
            soundOn: this.deps.sound.setting.load().sound_on,
            stickersOn: this.deps.stickerSetting.load().stickers,
        };
    }

    /** The fetched replay, or null once the load was aborted or the page shows the server as unreachable. */
    private async fetchReplay(
        loadReplay: LoadReplay,
        signal: AbortSignal,
    ): Promise<ReplayFetch | null> {
        try {
            return await loadReplayUntilFound(loadReplay, this.gameId, {
                onWaiting: () => this.dispatch({ kind: "load_waiting" }),
                setTimer: this.deps.clock.setTimer,
                signal,
            });
        } catch (error: unknown) {
            if (!isAbortError(error)) {
                this.dispatch({ kind: "load_unreachable" });
            }
            return null;
        }
    }

    /** The page after a fetch's answer. */
    private readFetched(fetched: ReplayFetch): ReplayPageStep {
        const opening: ReplayOpening = {
            animationsOn: this.deps.motionSetting.load().animations,
            autoplay: this.deps.autoplay ?? false,
            input: this.deps.inputSetting.load(),
            keepAutoWin: this.deps.autoWinSetting.load().keepBetweenRounds,
            prefs: this.deps.prefs.load(),
            roundListOpen: this.deps.roundListOpen ?? false,
            search: this.deps.location.search,
            soundOn: this.deps.sound.setting.load().sound_on,
            stickersOn: this.deps.stickerSetting.load().stickers,
        };
        const step = stepReplayPage(this.screen, {
            at: this.deps.clock.now(),
            fetched,
            kind: "fetched",
            opening,
        });
        logReadFailure(step.screen, this.screen);
        return step;
    }

    /**
     * Render the screen. Focus that was inside the page and lost its element to the render (a result's pager, the
     * seating's start, a move that can go no further, an option a panel hides) goes back to the page's root, so its keys
     * go on.
     */
    private show(screen: ReplayScreen): void {
        this.screen = screen;
        const { ownerDocument } = this.host;
        const hadFocus = this.host.contains(ownerDocument.activeElement);
        render(replayTemplate(screen, this.chrome, this.handlers), this.host);
        if (hadFocus) {
            this.keepFocusInside();
        }
    }

    private keepFocusInside(): void {
        const focused = this.host.ownerDocument.activeElement;
        const lost =
            !this.host.contains(focused) ||
            (focused instanceof HTMLButtonElement && focused.disabled) ||
            (focused instanceof HTMLElement && !isShown(focused));
        if (lost) {
            this.focus("root");
        }
    }

    private writeAddress(): void {
        const { screen } = this;
        if (screen.kind !== "loaded") {
            return;
        }
        const search = replayAddressSearch(
            this.deps.location.search,
            screen.replay.navigation,
            screen.view,
        );
        this.addressWriter.write(search);
    }
}

/** Mount the replay viewer into `host` and return its dispose. */
export function mountReplayView(
    host: HTMLElement,
    gameId: string,
    deps: ReplayViewDeps,
): () => void {
    const controller = new ReplayViewController(host, gameId, deps);
    return () => controller.dispose();
}
