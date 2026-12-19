import { type LoadedReplay, readReplay } from "@/entities/replay/model/read-replay";
import { parseReplayAddress, resolveReplayAddress } from "@/entities/replay/model/replay-address";
import { observeHeldUntil } from "@/entities/replay/model/replay-autoplay";
import { shownReplayCall } from "@/entities/replay/model/replay-calls";
import { lastCursor } from "@/entities/replay/model/replay-cursor";
import { stepLoaded } from "@/entities/replay/model/replay-page-loaded";
import {
    HTTP_NOT_FOUND,
    type ObserveOutcome,
    STREAM_START,
    answeredStream,
    awaitsPlayable,
    countdownOf,
    earliest,
    failedStream,
    nextRedraw,
    outcomeOf,
    polled,
    stickersChangeAt,
    streamReplay,
} from "@/entities/replay/model/replay-page-observe-stream";
import { NO_POINTED_TILE, armed, pacedObserve } from "@/entities/replay/model/replay-page-playback";
import {
    type LoadedInput,
    type LoadedReplayScreen,
    type LoadedStep,
    type ObserveEvent,
    type ObserveOpening,
    type ObserveStream,
    type ObserveWaitingScreen,
    type ReplayFailure,
    type ReplayOpening,
    type ReplayPageEvent,
    type ReplayPageStep,
    type ReplayScreen,
    type Timed,
    WRITE_ADDRESS,
    focusOn,
    isToggle,
    quiet,
} from "@/entities/replay/model/replay-page-screen";
import { type ReplayFetch } from "@/shared/api";

/**
 * The earliest logical time the page must be ticked at: autoplay's next move, a held button's next repeat, the hand
 * copy's notice ending, the observe stream's next request, its stickers' next change or the countdown's next second.
 * The view keeps one timer armed to it, as the live driver does to the client's deadlines.
 */
export function replayPageDeadline(screen: ReplayScreen): number | null {
    if (screen.kind === "observe_waiting") {
        return earliest([screen.stream.pollAt, screen.countdown?.redrawAt ?? null]);
    }
    if (screen.kind !== "loaded") {
        return null;
    }
    return earliest([
        screen.autoplay.dueAt,
        screen.hold?.repeatAt ?? null,
        screen.handCopy?.until ?? null,
        screen.observe?.pollAt ?? null,
        screen.observe === null ? null : stickersChangeAt(screen.observe),
    ]);
}

/** A loaded screen showing its view at `at`, autoplay stopped, from the opening's settings. */
function loadedScreen(
    replay: LoadedReplay,
    opening: ObserveOpening,
    shown: Pick<LoadedReplayScreen, "observe" | "seating" | "view"> & { readonly at: number },
): LoadedReplayScreen {
    const { view } = shown;
    return {
        ...NO_POINTED_TILE,
        animationsOn: opening.animationsOn,
        autoplay: { dueAt: null, heldUntil: null, playing: false },
        handCopy: null,
        hideHands: opening.prefs.hideHands,
        hold: null,
        input: opening.input,
        keepAutoWin: opening.keepAutoWin,
        kind: "loaded",
        observe: shown.observe,
        pressedStep: null,
        replay,
        roundListOpen: opening.roundListOpen,
        seating: shown.seating,
        settingsOpen: false,
        settingsTab: "game",
        showHints: opening.prefs.showHints,
        showRonpai: opening.prefs.showRonpai,
        showTsumogiri: opening.prefs.showTsumogiri,
        shownCall: shownReplayCall(replay, null, {
            announce: false,
            at: shown.at,
            from: null,
            to: view.cursor,
        }),
        soundOn: opening.soundOn,
        steppedStop: null,
        stickersOn: opening.stickersOn,
        toolsOpen: false,
        view,
        wheel: null,
    };
}

/**
 * A replay opened where its address says, from the seat it names; one whose address names no position, or any with the
 * sound on, opens on the seating, its start focused, unless autoplay was asked.
 */
function openedScreen(replay: LoadedReplay, opening: ReplayOpening, at: number): ReplayPageStep {
    const address = parseReplayAddress(opening.search);
    const view = resolveReplayAddress(replay.navigation, address, {
        bottomSeat: replay.firstDealerSeat,
        cursor: replay.opening,
        seatCount: replay.seatCount,
    });
    const screen = loadedScreen(replay, opening, {
        at,
        observe: null,
        seating: address.round === null || opening.soundOn,
        view,
    });
    if (opening.autoplay) {
        return { effects: [WRITE_ADDRESS], screen: armed(screen, at) };
    }
    return {
        effects: screen.seating ? [WRITE_ADDRESS, focusOn("start")] : [WRITE_ADDRESS],
        screen,
    };
}

/** A fetch's answer: a 404 the retries outlasted, another status refused, else the file read and opened. */
function onFetched(fetched: ReplayFetch, opening: ReplayOpening, at: number): ReplayPageStep {
    if (!fetched.ok) {
        const failure: ReplayFailure =
            fetched.status === HTTP_NOT_FOUND
                ? { kind: "not_found" }
                : { kind: "refused", status: fetched.status };
        return quiet({ failure, kind: "failed" });
    }
    const read = readReplay(fetched.content, "archive");
    return read.ok
        ? openedScreen(read.replay, opening, at)
        : quiet({ failure: read.unshowable, kind: "failed" });
}

/**
 * An observed game opened on its first playable records, autoplay on, with no seating, from the first dealer's seat:
 * at the first deal for a viewer who saw the countdown, else at the newest stop.
 */
function observedScreen(
    replay: LoadedReplay,
    stream: ObserveStream,
    {
        at,
        opening,
        sawCountdown,
    }: { readonly at: number; readonly opening: ObserveOpening; readonly sawCountdown: boolean },
): ReplayPageStep {
    const cursor = sawCountdown
        ? replay.opening
        : (lastCursor(replay.navigation) ?? replay.opening);
    const screen = loadedScreen(replay, opening, {
        at,
        observe: stream,
        seating: false,
        view: { bottomSeat: replay.firstDealerSeat, cursor },
    });
    const heldUntil = observeHeldUntil(replay.navigation, cursor, { at, opened: true });
    return quiet(pacedObserve({ ...screen, autoplay: { ...screen.autoplay, heldUntil } }, stream));
}

/**
 * An answer before the game can be played: a 404 shows the game gone, another failure asks again later; records that
 * play open the board, else the countdown shows from the answer.
 */
function onWaitingAnswer(screen: ObserveWaitingScreen, event: Timed<ObserveEvent>): ReplayPageStep {
    const outcome = outcomeOf(event);
    if (outcome.ok) {
        return onWaitingRecords(screen, outcome, event.at);
    }
    return outcome.status === HTTP_NOT_FOUND
        ? quiet({ kind: "observe_gone" })
        : quiet({ ...screen, stream: failedStream(screen.stream, outcome.status, event.at) });
}

/** Records before the game could be played: they open the board once they play, else the countdown shows. */
function onWaitingRecords(
    screen: ObserveWaitingScreen,
    { answer, opening }: Extract<ObserveOutcome, { readonly ok: true }>,
    at: number,
): ReplayPageStep {
    const stream = answeredStream(screen.stream, answer, at);
    const read = streamReplay(stream);
    if (read.ok) {
        return observedScreen(read.replay, stream, {
            at,
            opening,
            sawCountdown: screen.countdown !== null,
        });
    }
    if (stream.ended || !awaitsPlayable(read.unshowable)) {
        return quiet({ failure: read.unshowable, kind: "failed" });
    }
    return quiet({ countdown: countdownOf(answer, at), kind: "observe_waiting", stream });
}

/**
 * Autoplay waiting at the newest stop moves on once the stream brought a stop after it, when that stop is due, and
 * stops once the stream can bring none.
 */
function resumedAutoplay(screen: LoadedReplayScreen, observe: ObserveStream): LoadedReplayScreen {
    const { autoplay } = screen;
    return !autoplay.playing || autoplay.dueAt !== null ? screen : pacedObserve(screen, observe);
}

/**
 * An answer while the board shows: new records extend the replay in place, keeping the view, the reader's settings and
 * autoplay; a 404 keeps the board and stops asking; another failure asks again later.
 */
function onLoadedAnswer(
    screen: LoadedReplayScreen,
    stream: ObserveStream,
    event: Timed<ObserveEvent>,
): ReplayPageStep {
    const outcome = outcomeOf(event);
    if (!outcome.ok) {
        const observe = failedStream(stream, outcome.status, event.at);
        return quiet(resumedAutoplay({ ...screen, observe }, observe));
    }
    return extendedScreen(screen, answeredStream(stream, outcome.answer, event.at));
}

/**
 * The replay extended from the stream's records read on when an answer brought new ones or cut the stream, the view and
 * autoplay kept.
 */
function extendedScreen(screen: LoadedReplayScreen, observe: ObserveStream): ReplayPageStep {
    if (observe.progress === screen.observe?.progress && observe.cut === screen.observe.cut) {
        return quiet(resumedAutoplay({ ...screen, observe }, observe));
    }
    const read = streamReplay(observe);
    if (!read.ok) {
        return quiet({ failure: read.unshowable, kind: "failed" });
    }
    return quiet(resumedAutoplay({ ...screen, observe, replay: read.replay }, observe));
}

function onObserveEvent(screen: ReplayScreen, event: Timed<ObserveEvent>): ReplayPageStep {
    if (screen.kind === "observe_waiting") {
        return onWaitingAnswer(screen, event);
    }
    if (screen.kind === "loaded" && screen.observe !== null) {
        return onLoadedAnswer(screen, screen.observe, event);
    }
    return quiet(screen);
}

/** A tick before the game can be played: the stream's next request and the countdown's next second, once due. */
function onWaitingTick(screen: ObserveWaitingScreen, at: number): ReplayPageStep {
    const poll = polled(screen.stream, at);
    const { countdown } = screen;
    const redrawn =
        countdown === null || countdown.redrawAt === null || countdown.redrawAt > at
            ? countdown
            : {
                  ...countdown,
                  redrawAt: nextRedraw(countdown.availableAt, at),
                  remainingMs: Math.max(0, countdown.availableAt - at),
              };
    if (poll.stream === screen.stream && redrawn === countdown) {
        return quiet(screen);
    }
    return {
        effects: poll.effects,
        screen: { ...screen, countdown: redrawn, stream: poll.stream },
    };
}

/** An observed game's own transition writes no address: the page names only the game. */
function withoutAddress(step: LoadedStep): LoadedStep {
    return step.screen.observe === null
        ? step
        : { ...step, effects: step.effects.filter((effect) => effect.kind !== "write_address") };
}

const OBSERVE_IGNORED_INPUTS: ReadonlySet<LoadedInput["kind"]> = new Set([
    "move",
    "result_page",
    "select_round",
    "step_click",
    "step_press",
    "wheel",
    "toggle_play",
]);

function movesObservedCursor(event: LoadedInput): boolean {
    if (event.kind === "key") {
        return event.command === "play" || (event.command !== null && !isToggle(event.command));
    }
    return OBSERVE_IGNORED_INPUTS.has(event.kind);
}

function stepOther(screen: ReplayScreen, event: Timed<LoadedInput>): ReplayPageStep {
    if (screen.kind === "loaded" && screen.observe !== null && movesObservedCursor(event)) {
        return quiet(screen);
    }
    if (screen.kind === "loaded") {
        return withoutAddress(stepLoaded(screen, event));
    }
    if (screen.kind === "observe_waiting" && event.kind === "tick") {
        return onWaitingTick(screen, event.at);
    }
    return quiet(screen);
}

/**
 * The replay page's transition: the screen after `event` and the IO it asks of the view (writing the address, playing
 * a step's sounds, saving the reader's settings or the sound's, moving the focus). It reads no clock and arms no timer; the deadlines it keeps
 * (`replayPageDeadline`) come back as ticks. A move with nowhere to go, and any input the screen shown cannot take,
 * leaves the screen as it was, the same object.
 */
export function stepReplayPage(screen: ReplayScreen, event: ReplayPageEvent): ReplayPageStep {
    switch (event.kind) {
        case "load_started": {
            return quiet({ kind: "loading", waiting: false });
        }
        case "load_waiting": {
            return quiet(screen.kind === "loading" ? { kind: "loading", waiting: true } : screen);
        }
        case "load_unreachable": {
            return quiet(
                screen.kind === "loading"
                    ? { failure: { kind: "unreachable" }, kind: "failed" }
                    : screen,
            );
        }
        case "fetched": {
            return screen.kind === "loading"
                ? onFetched(event.fetched, event.opening, event.at)
                : quiet(screen);
        }
        case "observe_started": {
            return {
                effects: [{ from: 0, kind: "fetch_observe" }],
                screen: { countdown: null, kind: "observe_waiting", stream: STREAM_START },
            };
        }
        case "observe_fetched":
        case "observe_unreachable": {
            return onObserveEvent(screen, event);
        }
        case "show_failed": {
            return quiet({ failure: { kind: "show_failed" }, kind: "failed" });
        }
        default: {
            return stepOther(screen, event);
        }
    }
}
