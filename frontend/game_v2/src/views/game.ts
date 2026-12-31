import { reportBrowserError } from "@ronin/shared/browser-errors";
import { type TemplateResult, nothing, render } from "lit-html";
import { createRef } from "lit-html/directives/ref.js";

import {
    ARRIVAL_PACE_CLEARED,
    type AchievementSetting,
    type ArrivalPace,
    type AutoWinSetting,
    CLIENT_STEPPED,
    type ClientEffect,
    type FullscreenOffer,
    type GameSound,
    type InputSetting,
    type LiveClient,
    type LiveEvent,
    type MotionSetting,
    NO_PLAY_UI,
    type PlayCommand,
    type PlayUi,
    type PlayUiInput,
    SETTINGS_FOCUS_KEY,
    type StickerSetting,
    type WallHashCopyOutcome,
    applyKeepAutoWin,
    arriveAtPace,
    awaitsTable,
    dealtGameStart,
    decisionOf,
    failGameClient,
    intentCommand,
    nextCountdownChange,
    nextDeadline,
    roundTripShowsAnew,
    serverSilenceLimitMs,
    soundCues,
    staleSounds,
    startGameClient,
    startsDecisionStep,
    stepPlayUi,
    stepPreviewedClient,
    takesArrivalBeat,
    wakeArrivalPace,
} from "@/entities/client";
import { hasEnded, holdsSeat } from "@/entities/session";
import { BOARD_SELECTOR, DECISION_ACTION_FOCUS_KEY, followCallGathers } from "@/entities/table";
import { type TileSprite } from "@/entities/tile";
import { type HandoffRecovery, type RecoverHandoff, isAbortError } from "@/shared/api";
import { type Clock } from "@/shared/clock";
import { type Locale, type WindScript } from "@/shared/i18n";
import {
    type ConnectedView,
    type DeadlineTimer,
    type LocalStore,
    type SetBoardAppearance,
    type WatchPage,
    assertNever,
    createDeadlineTimer,
    focusByKey,
} from "@/shared/lib";
import {
    type ArrivalClass,
    CLOSE_CODE,
    type ClientMessage,
    LOG_TYPE_UNKNOWN,
    arrivalClassOf,
} from "@/shared/protocol";
import { type GameSessionData } from "@/shared/session";
import {
    type ConnectSocket,
    type GameConnection,
    type SocketHandlers,
    isSilenceClose,
} from "@/shared/websocket";
import { FreezeReports } from "@/views/freeze-reports";
import {
    type GameLinks,
    LOG_TYPE_ERROR,
    LOG_TYPE_SENT,
    type LogEntry,
    MAX_LOG_ENTRIES,
    brokenTemplate,
    gameTemplate,
    logEntryFor,
} from "@/views/game-page";
import { type DiscardLanding, LandingClacks, discardLandingOf } from "@/views/landing-clacks";

/** Where the game view's effects outside the socket land: the lobby's handoff storage and the page's location. */
export interface GameViewSink {
    readonly clearHandoff: (gameId: string) => void;
    readonly storeHandoff: (gameId: string, handoff: GameSessionData) => void;
    readonly leaveToLobby: () => void;
    /** Go to another game's page, under the game client's URL the lobby named, keeping this page's query. */
    readonly openGame: (gameId: string, gameClientUrl: string) => void;
    readonly reload: () => void;
}

export interface GameViewDeps {
    readonly clock: Clock;
    readonly connect: ConnectSocket;
    /** The lobby's handoff from this tab's storage, or null, when the view asks `recoverHandoff` for it. */
    readonly handoff: GameSessionData | null;
    readonly recoverHandoff: RecoverHandoff;
    readonly sink: GameViewSink;
    /** Keep and show the debug log of every message and transport event (the page's `?debug`). */
    readonly debug: boolean;
    /** The tile sprite's load, which the board's notice reports while the faces are missing. */
    readonly tileSprite: TileSprite;
    /** Whether the browser's bars take screen a swipe would give the table, which the board's notice says. */
    readonly browserBars: BrowserBars;
    /** Whether the page is in view, stuck, or back online, for its connection and the freezes it reports. */
    readonly watchPage: WatchPage;
    readonly links: GameLinks;
    readonly copyText: (text: string) => Promise<void>;
    readonly sound: GameSound;
    readonly inputSetting: LocalStore<InputSetting>;
    readonly achievementSetting: Pick<LocalStore<AchievementSetting>, "load">;
    readonly motionSetting: LocalStore<MotionSetting>;
    readonly stickerSetting: LocalStore<StickerSetting>;
    readonly autoWinSetting: LocalStore<AutoWinSetting>;
    readonly setLanguage: (locale: Locale) => void;
    readonly setWinds: (script: WindScript) => void;
    readonly setBoardAppearance: SetBoardAppearance;
    /** How long the page loader has shown at the mount, by its own animation: it shows from the page's first style. */
    readonly pageLoaderShownMs: number;
}

/**
 * The browser's bars over the page: shown while the viewport stands shorter than the large viewport a swipe gives
 * (a phone browser's address bar and toolbar); `subscribe` tells of each change as the viewport
 * resizes or the page enters or leaves full screen, and returns the unsubscribe.
 */
export interface BrowserBars {
    readonly canEnterLandscape: () => boolean;
    /** Put the page in full screen; only from inside the player's own tap, which a browser requires. */
    readonly enterFullscreen: (onLandscapeRefused: () => void) => void;
    /** Whether full screen is there to enter or to leave now; null off a touch device or where the browser has none, as an iPhone's. */
    readonly fullscreenOffer: () => FullscreenOffer | null;
    readonly leaveFullscreen: () => void;
    readonly shown: () => boolean;
    readonly subscribe: (listener: () => void) => () => void;
}

const LOADER_MIN_SHOWN_MS = 200;
const FAILED_PREVIEW: PlayUiInput = {
    kind: "discard_preview",
    motion: false,
    parsed: null,
    sent: null,
};

const TRANSPORT_BOUNDARY: ArrivalClass = { kind: "boundary", newHand: false };
const TRANSPORT_OPENED: ArrivalClass = { kind: "other" };

interface SocketEvent {
    readonly arrival: ArrivalClass;
    readonly event: LiveEvent;
    readonly generation: number;
}

interface DrainedEvent {
    readonly event: LiveEvent;
    readonly generation: number | null;
}

type SocketEffect = Extract<
    ClientEffect,
    { type: "open_socket" | "close_socket" | "probe_socket" | "send" }
>;
type SinkEffect = Extract<
    ClientEffect,
    {
        type:
            | "clear_handoff"
            | "redirect_to_lobby"
            | "store_handoff"
            | "redirect_to_game"
            | "save_keep_auto_win";
    }
>;

function describeError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** A lookup of the handoff that failed, as the lobby's answer; null for one that dispose cancelled. */
function failedRecovery(error: unknown, signal: AbortSignal): HandoffRecovery | null {
    if (signal.aborted || isAbortError(error)) {
        return null;
    }
    return { detail: describeError(error), kind: "failed" };
}

/** The next logical time the driver must tick at: a deadline the state holds, or a change of its countdown. */
function nextWake(state: LiveClient): number | null {
    const wakes = [nextDeadline(state), nextCountdownChange(state)].filter((at) => at !== null);
    return wakes.length === 0 ? null : Math.min(...wakes);
}

/**
 * The live driver of the game client's dispatcher for one mount: it stamps every timer and button event with the
 * clock's time and every socket event with the time the arrival pacer releases it, steps the dispatcher, plays the
 * sounds each step makes, executes the effects it returns in order and renders the state. Events raised while effects run are queued behind the current one. After each step it
 * arms one timer to the state's next deadline or countdown change, which comes back as a tick; a timer that was
 * replaced, a socket that was closed, or anything after `dispose` is dropped, so nothing restarts a disposed session. A step, an effect or a
 * render (a redraw of the view's own included) that throws ends the client as failed, shown on the page, instead of
 * leaving it stuck: a protocol failure never throws here, since the dispatcher recovers from it itself, so what does
 * is a bug in the client. It keeps the socket's silence limit on the client's policy (`serverSilenceLimitMs`).
 */
class GameViewController {
    private readonly host: HTMLElement;
    private readonly deps: GameViewDeps;
    private readonly panel = createRef<HTMLElement>();
    private readonly queue: DrainedEvent[] = [];
    private readonly log: LogEntry[] | null;
    private state: LiveClient;
    private ui: PlayUi;
    private readonly stopTileSprite: () => void;
    private readonly stopBrowserBars: () => void;
    private readonly stopPageWatch: () => void;
    private readonly freezes: FreezeReports;
    /**
     * The control that opened a modal panel (the leave question, the controls' help), which takes the focus back as the
     * panel closes, or the cog when the menu row that opened it is gone.
     */
    private panelOpener: HTMLElement | null = null;
    private readonly recovery = new AbortController();
    private readonly timer: DeadlineTimer;
    private readonly clacks: LandingClacks;
    private readonly stopCallGathers: () => void;
    private socket: GameConnection | null = null;
    /**
     * The sockets given up while still open, by generation, kept until the seat no longer hangs on when the server hears
     * of their close, or until they close by themselves.
     */
    private readonly lapsedSockets = new Map<number, GameConnection>();
    private socketGeneration = 0;
    private disposed = false;
    /** The failed state could not be drawn either, so the page draws nothing more. */
    private broken = false;
    private draining = false;
    private logAppended = 0;
    private logAppendedAtDraw = 0;
    /** When the page loader showed, on the clock. */
    private readonly loaderShownAt: number;
    private tableSeen = false;
    /** Until when the dealt board stays under a loader that showed only a moment ago, or null. */
    private boardHeldUntil: number | null = null;
    private arrivals: ArrivalPace<SocketEvent> = ARRIVAL_PACE_CLEARED;
    private arrivalsWakeAt: number | null = null;

    constructor(host: HTMLElement, gameId: string, deps: GameViewDeps) {
        this.host = host;
        this.deps = deps;
        this.log = deps.debug ? [] : null;
        this.timer = createDeadlineTimer(deps.clock, (at) => this.wake(at));
        this.clacks = new LandingClacks(deps.clock, deps.sound);
        this.stopCallGathers = followCallGathers(host, (gather) =>
            this.clacks.followGather(gather),
        );
        this.loaderShownAt = deps.clock.now() - deps.pageLoaderShownMs;
        this.ui = {
            ...NO_PLAY_UI,
            achievementsShown: deps.achievementSetting.load().shown,
            animationsOn: deps.motionSetting.load().animations,
            browserBars: deps.browserBars.shown(),
            canEnterLandscape: deps.browserBars.canEnterLandscape(),
            fullscreenOffer: deps.browserBars.fullscreenOffer(),
            input: deps.inputSetting.load(),
            soundOn: deps.sound.setting.load().sound_on,
            stickersOn: deps.stickerSetting.load().stickers,
            tileSprite: deps.tileSprite.status(),
        };
        this.stopTileSprite = this.followTileSprite();
        this.stopBrowserBars = this.followBrowserBars();
        this.freezes = new FreezeReports(deps.clock);
        const { effects, state } = startGameClient(gameId, deps.handoff, deps.clock.now());
        this.state = applyKeepAutoWin(state, deps.autoWinSetting.load().keepBetweenRounds);
        this.settle(effects);
        this.stopPageWatch = this.followPage();
    }

    /** Hurry the connection as the page or its network returns, and keep the page's freezes; returns its unsubscribe. */
    private followPage(): () => void {
        const resume = (): void => {
            this.dispatch({ at: this.deps.clock.now(), kind: "resumed" });
        };
        return this.deps.watchPage({
            onFreeze: (durationMs, endedAt) => this.freezes.takePageFreeze(durationMs, endedAt),
            onHidden: () => this.freezes.pageHidden(),
            onOnline: resume,
            onShown: () => {
                this.freezes.pageShown();
                resume();
            },
        });
    }

    /** Draw the page again as the tile sprite's load moves on; returns its unsubscribe. */
    private followTileSprite(): () => void {
        return this.deps.tileSprite.subscribe((tileSprite) => {
            this.guard(() => {
                this.ui = stepPlayUi(this.state, this.ui, {
                    kind: "tile_sprite",
                    status: tileSprite,
                });
                this.draw();
            });
        });
    }

    /** Draw the page again as the browser's bars show or collapse; returns its unsubscribe. */
    private followBrowserBars(): () => void {
        const { browserBars } = this.deps;
        return browserBars.subscribe(() => {
            this.guard(() => {
                this.ui = stepPlayUi(this.state, this.ui, {
                    fullscreenOffer: browserBars.fullscreenOffer(),
                    kind: "browser_bars",
                    shown: browserBars.shown(),
                });
                this.draw();
            });
        });
    }

    private cancelPendingWork(): void {
        this.queue.length = 0;
        this.clacks.cancel();
        this.timer.disarm();
    }

    hasEnded(): boolean {
        return hasEnded(this.state.session);
    }

    dispose(): void {
        this.disposed = true;
        this.stopCallGathers();
        this.stopTileSprite();
        this.stopBrowserBars();
        this.stopPageWatch();
        this.recovery.abort();
        this.cancelPendingWork();
        this.closeSocket();
        this.disconnectLapsedSockets();
        render(nothing, this.host);
    }

    private readonly landscapeRefused = (): void => {
        this.guard(() => {
            this.ui = stepPlayUi(this.state, this.ui, { kind: "landscape_refused" });
            this.draw();
        });
    };

    private readonly command = (command: PlayCommand): void => {
        if (command.kind === "intent") {
            this.dispatch({ at: this.deps.clock.now(), intent: command.intent, kind: "intent" });
            return;
        }
        if (command.kind === "reload") {
            this.deps.sink.reload();
            return;
        }
        if (command.kind === "enter_fullscreen") {
            this.deps.browserBars.enterFullscreen(this.landscapeRefused);
            return;
        }
        if (command.kind === "leave_fullscreen") {
            this.deps.browserBars.leaveFullscreen();
            return;
        }
        if (command.kind === "play_volume_sample") {
            this.clacks.playVolumeSample();
            return;
        }
        if (command.kind === "copy_wall_hash") {
            void this.copyWallHash(command.hash);
            return;
        }
        this.guard(() => this.changeUi(command));
    };

    private async copyWallHash(hash: string): Promise<void> {
        let outcome: WallHashCopyOutcome = "copied";
        try {
            await this.deps.copyText(hash);
        } catch (error: unknown) {
            console.error("The wall hash could not be copied:", error);
            outcome = "failed";
        }
        this.guard(() => {
            this.ui = stepPlayUi(this.state, this.ui, { hash, kind: "wall_hash_copy", outcome });
            this.draw();
        });
    }

    private readonly changeLanguage = (locale: Locale): void => {
        this.deps.setLanguage(locale);
        this.guard(() => this.draw());
    };

    private readonly changeWinds = (script: WindScript): void => {
        this.deps.setWinds(script);
        this.guard(() => this.draw());
    };

    private readonly changeBoardAppearance: SetBoardAppearance = (change): void => {
        this.deps.setBoardAppearance(change);
        this.guard(() => this.draw());
    };

    /** Run a redraw outside a step: a throw in it ends the client as failed, as a step's does. */
    private guard(action: () => void): void {
        if (this.disposed) {
            return;
        }
        try {
            action();
        } catch (error: unknown) {
            this.fail(error);
        }
    }

    private changeUi(
        command: Exclude<
            PlayCommand,
            {
                kind:
                    | "intent"
                    | "reload"
                    | "enter_fullscreen"
                    | "leave_fullscreen"
                    | "play_volume_sample"
                    | "copy_wall_hash";
            }
        >,
    ): void {
        if (
            command.kind === "ask_leave" ||
            command.kind === "show_controls" ||
            command.kind === "show_game_info"
        ) {
            this.panelOpener = this.focusedControl();
        }
        const previousPick = this.ui.meldPick;
        const fromControl = this.focusedControl() instanceof HTMLButtonElement;
        this.ui = stepPlayUi(this.state, this.ui, command);
        if (!this.ui.soundOn) {
            this.clacks.cancel();
        }
        this.saveSetting(command);
        this.draw();
        this.focusAfterCommand(command, previousPick, fromControl);
        if (startsDecisionStep(this.state, this.ui, command)) {
            this.dispatch({
                at: this.deps.clock.now(),
                intent: { type: "start_decision_step" },
                kind: "intent",
            });
        }
    }

    private focusAfterCommand(
        command: PlayCommand,
        previousPick: PlayUi["meldPick"],
        fromControl: boolean,
    ): void {
        if (fromControl && command.kind === "pick_meld" && this.ui.meldPick !== null) {
            focusByKey(this.host, DECISION_ACTION_FOCUS_KEY, { preventScroll: true });
        }
        if (fromControl && command.kind === "step_back" && previousPick !== null) {
            focusByKey(this.host, previousPick.meld, { preventScroll: true });
        }
        if (
            command.kind === "cancel_leave" ||
            command.kind === "close_controls" ||
            command.kind === "close_game_info"
        ) {
            this.refocusPanelOpener();
        }
    }

    private refocusPanelOpener(): void {
        const opener = this.panelOpener;
        this.panelOpener = null;
        if (opener === null) {
            return;
        }
        if (opener.isConnected) {
            opener.focus();
            return;
        }
        focusByKey(this.host, SETTINGS_FOCUS_KEY);
    }

    private saveSetting(command: PlayCommand): void {
        if (command.kind === "toggle_sound") {
            this.deps.sound.setting.save({ sound_on: this.ui.soundOn });
        }
        if (command.kind === "toggle_animations") {
            this.deps.motionSetting.save({ animations: this.ui.animationsOn });
        }
        if (command.kind === "toggle_stickers_on") {
            this.deps.stickerSetting.save({ stickers: this.ui.stickersOn });
        }
        if (command.kind === "set_input") {
            this.deps.inputSetting.save(this.ui.input);
        }
    }

    private renderKeepingFocus(template: TemplateResult): void {
        const { activeElement, body } = this.host.ownerDocument;
        const pageFocus =
            activeElement === null || activeElement === body || this.host.contains(activeElement);
        render(template, this.host);
        if (pageFocus) {
            this.keepFocusOnBoard();
        }
    }

    /**
     * Focus resting on the page's body (a page that opened mid-game) or taken by a render (the opening screen's OK, a
     * discarded drawn tile, a result's buttons as the next deal comes) goes to the board, which holds the game's keys; a
     * panel's own focus takes it from there.
     */
    private keepFocusOnBoard(): void {
        const focused = this.host.ownerDocument.activeElement;
        const kept =
            focused instanceof HTMLElement &&
            this.host.contains(focused) &&
            !(focused instanceof HTMLButtonElement && focused.disabled);
        if (!kept) {
            this.host
                .querySelector<HTMLElement>(`.game__play ${BOARD_SELECTOR}`)
                ?.focus({ preventScroll: true });
        }
    }

    private focusedControl(): HTMLElement | null {
        const focused = this.host.ownerDocument.activeElement;
        return focused instanceof HTMLElement && this.host.contains(focused) ? focused : null;
    }

    private dispatch(event: LiveEvent): void {
        if (this.disposed) {
            return;
        }
        this.enqueue(event, null);
        this.settleUnlessDraining();
    }

    private enqueue(event: LiveEvent, generation: number | null): void {
        if (this.log !== null) {
            this.appendLog(logEntryFor(event));
        }
        this.queue.push({ event, generation });
    }

    private settleUnlessDraining(): void {
        if (!this.draining) {
            this.settle([]);
        }
    }

    /**
     * Queue the socket events the arrival pacer released, stamped with the time of their release, for the caller's
     * settle. A release of at most one move draws what it queued before each next event, so the board flies that move
     * instead of snapping over a discard and the draw notice behind it; a longer release stays one jump.
     */
    private enqueueReleased(released: readonly SocketEvent[], at: number): void {
        const drawEach = released.filter(({ arrival }) => takesArrivalBeat(arrival)).length <= 1;
        for (const { event, generation } of released) {
            if (drawEach && this.queue.length > 0) {
                this.settleUnlessDraining();
            }
            this.enqueue({ ...event, at }, generation);
        }
    }

    /**
     * A socket event enters the arrival pacer, never the dispatcher directly: what it releases is stepped in one settle,
     * and an event it holds arms the timer to its wake, since no settle follows.
     */
    private arrive(event: LiveEvent, generation: number, arrival: ArrivalClass): void {
        this.guard(() => {
            const paced = arriveAtPace(
                this.arrivals,
                { arrival, event: { arrival, event, generation }, receivedAt: event.at },
                decisionOf(this.state) !== null,
            );
            this.arrivals = paced.state;
            this.arrivalsWakeAt = paced.wakeAt;
            if (paced.release.length === 0) {
                this.armDeadline();
                return;
            }
            this.enqueueReleased(paced.release, event.at);
            this.settleUnlessDraining();
        });
    }

    /** The timer came: first what the arrival pacer releases by now, then the dispatcher's tick. */
    private wake(at: number): void {
        if (this.disposed) {
            return;
        }
        const paced = wakeArrivalPace(this.arrivals, at);
        this.arrivals = paced.state;
        this.arrivalsWakeAt = paced.wakeAt;
        this.enqueueReleased(paced.release, at);
        this.enqueue({ at, kind: "tick" }, null);
        this.settleUnlessDraining();
    }

    /** Run `effects`, then step every queued event; then arm the next deadline and render. */
    private settle(effects: readonly ClientEffect[]): void {
        this.draining = true;
        try {
            this.runEffects(effects);
            this.drainQueue();
            this.show();
        } catch (error: unknown) {
            this.fail(error);
        } finally {
            this.draining = false;
        }
    }

    /** Arm the next deadline, keep the socket's silence limit on the client's policy and render. */
    private show(): void {
        if (!this.disposed) {
            this.holdBoardUnderLoader();
            this.armDeadline();
            this.socket?.setSilenceLimit(serverSilenceLimitMs(this.state));
            this.draw();
        }
    }

    /**
     * Keep a freshly dealt game start's board under a loader that showed less than `LOADER_MIN_SHOWN_MS` ago, so the
     * loader never blinks. A snapshot (a resumed round, or a start confirm
     * that may be near its end) or an end never waits, and a hold ends as soon as the state is no longer that fresh
     * start.
     */
    private holdBoardUnderLoader(): void {
        const now = this.deps.clock.now();
        const freshStart = dealtGameStart(this.state);
        if (this.boardHeldUntil !== null && (now >= this.boardHeldUntil || !freshStart)) {
            this.boardHeldUntil = null;
        }
        if (this.tableSeen || awaitsTable(this.state)) {
            return;
        }
        this.tableSeen = true;
        const shownFor = now - this.loaderShownAt;
        if (freshStart && shownFor < LOADER_MIN_SHOWN_MS) {
            this.boardHeldUntil = this.loaderShownAt + LOADER_MIN_SHOWN_MS;
        }
    }

    private drainQueue(): void {
        for (let queued = this.queue.shift(); queued !== undefined; queued = this.queue.shift()) {
            if (queued.generation === null || queued.generation === this.socketGeneration) {
                this.step(queued.event);
            }
        }
    }

    private step(next: LiveEvent): void {
        const before = this.state;
        const sentAt = this.ui.discardPreview?.at ?? null;
        const { effects, preview, state } = stepPreviewedClient(before, next);
        const motion = this.ui.animationsOn;
        this.state = state;
        const holds = holdsSeat(state.session);
        const seatMoved = holds !== holdsSeat(before.session);
        if (seatMoved) {
            this.freezes.followSeat(holds);
        }
        if ((seatMoved && holds) || hasEnded(state.session)) {
            this.disconnectLapsedSockets();
        }
        this.ui = stepPlayUi(state, this.ui, { ...preview, kind: "discard_preview", motion });
        this.ui = stepPlayUi(
            state,
            this.ui,
            next.kind === "intent" ? intentCommand(next.intent) : CLIENT_STEPPED,
        );
        this.playSounds(before, state, discardLandingOf(motion, this.ui.previewOutcome, sentAt));
        this.runEffects(effects);
    }

    /** Play the sounds a step made, while the player keeps the sound on. */
    private playSounds(before: LiveClient, after: LiveClient, landing: DiscardLanding): void {
        const stale = staleSounds(before, after);
        if (stale.all) {
            this.clacks.cancel();
        }
        if (stale.decisionChime) {
            this.clacks.cancelDecision();
        }
        if (!this.ui.soundOn) {
            return;
        }
        this.clacks.play(soundCues(before, after), landing);
    }

    /**
     * End the client as failed after a throw in a step, an effect or a render: the error on the console, whatever the
     * log, the queue and the socket dropped, and the failed state shown.
     */
    private fail(error: unknown): void {
        console.error("The game page failed:", error);
        reportBrowserError("game_failed", error);
        const detail = describeError(error);
        this.cancelPendingWork();
        this.state = failGameClient(this.state, detail);
        this.appendLog({
            at: this.deps.clock.now(),
            kind: LOG_TYPE_ERROR,
            text: `Client failed: ${detail}`,
        });
        this.closeSocket();
        this.disconnectLapsedSockets();
        try {
            this.ui = stepPlayUi(this.state, this.ui, FAILED_PREVIEW);
            this.show();
        } catch (drawError: unknown) {
            this.showBroken(drawError);
        }
    }

    /** Give up drawing the board for good. */
    private showBroken(drawError: unknown): void {
        console.error("The failed game page could not be drawn:", drawError);
        reportBrowserError("game_draw_failed", drawError);
        this.broken = true;
        this.timer.disarm();
        render(brokenTemplate(this.commandWhenBroken), this.host);
    }

    private readonly commandWhenBroken = (command: PlayCommand): void => {
        const { sink } = this.deps;
        if (command.kind === "reload") {
            sink.reload();
            return;
        }
        sink.clearHandoff(this.state.session.gameId);
        sink.leaveToLobby();
    };

    private appendLog(entry: LogEntry | null): void {
        const { log } = this;
        if (entry === null || log === null) {
            return;
        }
        log.push(entry);
        this.logAppended += 1;
        if (log.length > MAX_LOG_ENTRIES) {
            log.splice(0, log.length - MAX_LOG_ENTRIES);
        }
    }

    private draw(): void {
        if (this.disposed || this.broken) {
            return;
        }
        const {
            changeLanguage,
            changeBoardAppearance,
            changeWinds,
            command,
            log,
            panel,
            state,
            ui,
        } = this;
        const props = {
            clock: this.deps.clock,
            holdingBoard: this.boardHeldUntil !== null,
            links: this.deps.links,
            log,
            onBoardAppearance: changeBoardAppearance,
            onCommand: command,
            onLanguage: changeLanguage,
            onWinds: changeWinds,
            panel,
            state,
            ui,
        };
        this.renderKeepingFocus(gameTemplate(props));
        if (panel.value && this.logAppended !== this.logAppendedAtDraw) {
            panel.value.scrollTop = panel.value.scrollHeight;
        }
        this.logAppendedAtDraw = this.logAppended;
    }

    private runEffects(effects: readonly ClientEffect[]): void {
        for (const effect of effects) {
            if (this.disposed) {
                return;
            }
            this.runEffect(effect);
        }
    }

    private runEffect(effect: ClientEffect): void {
        switch (effect.type) {
            case "open_socket":
            case "close_socket":
            case "probe_socket":
            case "send": {
                this.runSocketEffect(effect);
                return;
            }
            case "clear_handoff":
            case "store_handoff":
            case "redirect_to_lobby":
            case "redirect_to_game":
            case "save_keep_auto_win": {
                this.runSinkEffect(effect);
                return;
            }
            case "recover_handoff": {
                void this.recover();
                return;
            }
            case "report_protocol_failure": {
                this.reportProtocolFailure(effect.detail);
                return;
            }
            default: {
                assertNever(effect);
            }
        }
    }

    private runSocketEffect(effect: SocketEffect): void {
        switch (effect.type) {
            case "open_socket": {
                this.openSocket(effect.url);
                return;
            }
            case "close_socket": {
                this.closeSocket();
                return;
            }
            case "probe_socket": {
                this.socket?.probe();
                return;
            }
            case "send": {
                this.send(effect.message);
                return;
            }
            default: {
                assertNever(effect);
            }
        }
    }

    private send(message: ClientMessage): void {
        this.socket?.send(message);
        this.appendLog({
            at: this.state.now,
            kind: LOG_TYPE_SENT,
            text: JSON.stringify(message, null, 2),
        });
    }

    /**
     * A server message the client could not read or take: always on the console, whatever the log; the state counts it
     * for the board's notice and recovers from it itself, since the table may be wrong until a snapshot.
     */
    private reportProtocolFailure(detail: string): void {
        const text = `Protocol failure: ${detail}`;
        console.error(text);
        reportBrowserError("game_protocol_failure", detail);
        this.appendLog({ at: this.state.now, kind: LOG_TYPE_UNKNOWN, text });
    }

    private runSinkEffect(effect: SinkEffect): void {
        const { sink } = this.deps;
        if (effect.type === "clear_handoff") {
            sink.clearHandoff(effect.gameId);
        } else if (effect.type === "store_handoff") {
            sink.storeHandoff(effect.gameId, effect.handoff);
        } else if (effect.type === "redirect_to_lobby") {
            sink.leaveToLobby();
        } else if (effect.type === "save_keep_auto_win") {
            this.deps.autoWinSetting.save({ keepBetweenRounds: effect.keep });
        } else {
            sink.openGame(effect.gameId, effect.gameClientUrl);
        }
    }

    /**
     * Ask the lobby for the player's game and hand its answer to the dispatcher; a request that fails is an answer
     * too, but one cancelled by dispose is dropped.
     */
    private async recover(): Promise<void> {
        const { signal } = this.recovery;
        const recovery = await this.deps
            .recoverHandoff(signal)
            .catch((error: unknown) => failedRecovery(error, signal));
        if (recovery !== null) {
            this.dispatch({ at: this.deps.clock.now(), kind: "handoff_recovered", recovery });
        }
    }

    /** Open a socket; a factory that throws (a refused URL, say) is reported as a failed connection's close. */
    private openSocket(url: string): void {
        this.closeSocket();
        try {
            this.socket = this.deps.connect(url, this.handlersFor(this.socketGeneration));
        } catch (error: unknown) {
            const reason = `connect_failed: ${describeError(error)}`;
            const at = this.deps.clock.now();
            this.dispatch({
                at,
                code: CLOSE_CODE.ABNORMAL,
                kind: "transport_closed",
                reason,
            });
        }
    }

    private closeSocket(): void {
        this.socketGeneration += 1;
        this.socket?.disconnect();
        this.forgetSocket();
        this.arrivals = ARRIVAL_PACE_CLEARED;
        this.arrivalsWakeAt = null;
    }

    /** No socket is left, nor what the page showed of it. */
    private forgetSocket(): void {
        this.socket = null;
        this.ui = stepPlayUi(this.state, this.ui, { kind: "round_trip", roundTripMs: null });
        this.ui = stepPlayUi(this.state, this.ui, { kind: "server_stall", stalled: false });
    }

    /**
     * Close the sockets given up, once the seat is held on another, when the server takes nothing more from them, or the
     * session ended, when they should let the seat go.
     */
    private disconnectLapsedSockets(): void {
        for (const socket of this.lapsedSockets.values()) {
            socket.disconnect();
        }
        this.lapsedSockets.clear();
    }

    /** Socket callbacks that reach the arrival pacer only while their socket is the current one. */
    private handlersFor(generation: number): SocketHandlers {
        const { clock } = this.deps;
        const fromCurrent = (event: LiveEvent, arrival: ArrivalClass): void => {
            if (generation === this.socketGeneration && this.socket !== null) {
                this.arrive(event, generation, arrival);
            }
        };
        return {
            onClose: (code, reason) => {
                const current = generation === this.socketGeneration ? this.socket : null;
                if (current !== null && isSilenceClose(reason)) {
                    this.lapsedSockets.set(generation, current);
                }
                fromCurrent(
                    { at: clock.now(), code, kind: "transport_closed", reason },
                    TRANSPORT_BOUNDARY,
                );
                if (generation === this.socketGeneration) {
                    this.forgetSocket();
                }
            },
            onError: (detail) =>
                fromCurrent(
                    { at: clock.now(), detail, kind: "transport_error" },
                    TRANSPORT_BOUNDARY,
                ),
            onMessage: (raw) =>
                fromCurrent({ at: clock.now(), kind: "server_message", raw }, arrivalClassOf(raw)),
            onOpen: () =>
                fromCurrent({ at: clock.now(), kind: "transport_opened" }, TRANSPORT_OPENED),
            onReleased: () => this.lapsedSockets.delete(generation),
            onRoundTrip: (roundTripMs) => {
                if (generation === this.socketGeneration) {
                    this.guard(() => this.showRoundTrip(roundTripMs));
                    this.reportFreeze();
                }
            },
            onStall: (stall) => {
                if (generation === this.socketGeneration) {
                    this.freezes.followStall(stall);
                    this.guard(() => this.showStall(stall !== null));
                }
            },
            onUndecodableFrame: (detail) =>
                fromCurrent(
                    { at: clock.now(), detail, kind: "frame_undecodable" },
                    TRANSPORT_BOUNDARY,
                ),
        };
    }

    private reportFreeze(): void {
        const message = this.freezes.takeMessage();
        if (message !== null) {
            this.send(message);
        }
    }

    private showStall(stalled: boolean): void {
        this.ui = stepPlayUi(this.state, this.ui, { kind: "server_stall", stalled });
        this.draw();
    }

    private showRoundTrip(roundTripMs: number): void {
        const before = this.ui;
        this.ui = stepPlayUi(this.state, before, { kind: "round_trip", roundTripMs });
        if (roundTripShowsAnew(this.state, before, this.ui)) {
            this.draw();
        }
    }

    /**
     * Keep one timer armed to the earliest of the state's next wake, the loader's hold and the arrival pacer's wake; a
     * replaced timer's late callback is dropped.
     */
    private armDeadline(): void {
        const wakes = [nextWake(this.state), this.boardHeldUntil, this.arrivalsWakeAt].filter(
            (at) => at !== null,
        );
        this.timer.arm(wakes.length === 0 ? null : Math.min(...wakes));
    }
}

/** Mount the live game into `host`; its dispose cancels the timer and the socket. */
export function mountGameView(
    host: HTMLElement,
    gameId: string,
    deps: GameViewDeps,
): ConnectedView {
    const controller = new GameViewController(host, gameId, deps);
    return { dispose: () => controller.dispose(), hasEnded: () => controller.hasEnded() };
}
