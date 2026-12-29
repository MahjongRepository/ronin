import { type LoadedReplay, readReplay } from "@/entities/replay/model/read-replay";
import { parseReplayAddress, resolveReplayAddress } from "@/entities/replay/model/replay-address";
import { shownReplayCall } from "@/entities/replay/model/replay-calls";
import { newestStopCursor } from "@/entities/replay/model/replay-cursor";
import { stepLoaded } from "@/entities/replay/model/replay-page-loaded";
import {
    STREAM_START,
    answeredStream,
    awaitsPlayable,
    countdownOf,
    earliest,
    lostStream,
    nextRedraw,
    openedStream,
    reopenedStream,
    stickersChangeAt,
    streamReplay,
} from "@/entities/replay/model/replay-page-observe-stream";
import {
    NO_POINTED_TILE,
    armed,
    followed,
    followedFrom,
} from "@/entities/replay/model/replay-page-playback";
import {
    type LoadedInput,
    type LoadedReplayScreen,
    type LoadedStep,
    type ObserveAnswered,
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

const HTTP_NOT_FOUND = 404;

/**
 * The earliest logical time the page must be ticked at: autoplay's next move, a held button's next repeat, a
 * copy's notice ending, the observe stream's opening again, its stickers' next end or the countdown's next second.
 * The view keeps one timer armed to it, as the live driver does to the client's deadlines.
 */
export function replayPageDeadline(screen: ReplayScreen): number | null {
    if (screen.kind === "observe_waiting") {
        return earliest([screen.stream.reopenAt, screen.countdown?.redrawAt ?? null]);
    }
    if (screen.kind !== "loaded") {
        return null;
    }
    return earliest([
        screen.autoplay.dueAt,
        screen.hold?.repeatAt ?? null,
        screen.textCopy?.until ?? null,
        screen.observe?.reopenAt ?? null,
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
        autoplay: { dueAt: null, playing: false, resultHold: null },
        confirmingLeave: false,
        hideHands: opening.prefs.hideHands,
        hold: null,
        input: opening.input,
        keepAutoWin: opening.keepAutoWin,
        kind: "loaded",
        observe: shown.observe,
        pressedStep: null,
        repeatGuard: null,
        replay,
        roundListOpen: opening.roundListOpen,
        seating: shown.seating,
        settingsOpen: false,
        settingsTab: "game",
        showControls: opening.prefs.showControls,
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
        textCopy: null,
        toolsOpen: false,
        view,
        wallOpen: null,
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
        waited,
    }: {
        readonly at: number;
        readonly opening: ObserveOpening;
        readonly waited: ObserveWaitingScreen;
    },
): ReplayPageStep {
    const cursor =
        waited.countdown === null
            ? (newestStopCursor(replay.navigation) ?? replay.opening)
            : replay.opening;
    const screen = loadedScreen(replay, opening, {
        at,
        observe: stream,
        seating: false,
        view: { bottomSeat: replay.firstDealerSeat, cursor },
    });
    return quiet(followedFrom({ ...screen, confirmingLeave: waited.confirmingLeave }, at));
}

/** A loss before the game can be played: it shows the game gone, or opens the stream again later. */
function onWaitingEvent(screen: ObserveWaitingScreen, event: Timed<ObserveEvent>): ReplayPageStep {
    if (event.kind === "observe_answered") {
        return onWaitingRecords(screen, event);
    }
    return event.gone
        ? quiet({ kind: "observe_gone" })
        : quiet({ ...screen, stream: lostStream(screen.stream, false, event.at) });
}

/** Records before the game could be played: they open the board once they play, else the countdown shows. */
function onWaitingRecords(
    screen: ObserveWaitingScreen,
    { answer, at, opening }: Timed<ObserveAnswered>,
): ReplayPageStep {
    const stream = answeredStream(screen.stream, answer, at);
    const read = streamReplay(stream);
    if (read.ok) {
        return observedScreen(read.replay, stream, {
            at,
            opening,
            waited: screen,
        });
    }
    if (stream.ended || !awaitsPlayable(read.unshowable)) {
        return quiet({ failure: read.unshowable, kind: "failed" });
    }
    return quiet({ ...screen, countdown: countdownOf(answer, at), stream });
}

/** The board on its changed stream, autoplay going on with whatever it brought. */
function onStream(screen: LoadedReplayScreen, at: number): ReplayPageStep {
    return quiet(screen.autoplay.playing ? followed(screen, at) : screen);
}

/**
 * The stream's news while the board shows: new records extend the replay in place, keeping the view, the reader's
 * settings and autoplay; a loss keeps the board.
 */
function onLoadedEvent(
    screen: LoadedReplayScreen,
    stream: ObserveStream,
    event: Timed<ObserveEvent>,
): ReplayPageStep {
    if (event.kind === "observe_lost") {
        return onStream({ ...screen, observe: lostStream(stream, event.gone, event.at) }, event.at);
    }
    const observe = answeredStream(stream, event.answer, event.at);
    if (observe.progress === stream.progress) {
        return onStream({ ...screen, observe }, event.at);
    }
    const read = streamReplay(observe);
    return read.ok
        ? onStream({ ...screen, observe, replay: read.replay }, event.at)
        : quiet({ failure: read.unshowable, kind: "failed" });
}

function onObserveEvent(screen: ReplayScreen, event: Timed<ObserveEvent>): ReplayPageStep {
    if (screen.kind === "observe_waiting") {
        return onWaitingEvent(screen, event);
    }
    if (screen.kind === "loaded" && screen.observe !== null) {
        return onLoadedEvent(screen, screen.observe, event);
    }
    return quiet(screen);
}

/** A tick before the game can be played: a lost stream opened again and the countdown's next second, once due. */
function onWaitingTick(screen: ObserveWaitingScreen, at: number): ReplayPageStep {
    const poll = reopenedStream(screen.stream, at);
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

/** The viewer's inputs a countdown takes: the leave question asked, and taken back. */
function onWaitingInput(screen: ObserveWaitingScreen, event: Timed<LoadedInput>): ReplayPageStep {
    switch (event.kind) {
        case "tick": {
            return onWaitingTick(screen, event.at);
        }
        case "ask_leave": {
            return quiet({ ...screen, confirmingLeave: true });
        }
        case "cancel_leave": {
            return { effects: [focusOn("root")], screen: { ...screen, confirmingLeave: false } };
        }
        default: {
            return quiet(screen);
        }
    }
}

/** An observed game's own transition writes no address: the page names only the game. */
function withoutAddress(step: LoadedStep): LoadedStep {
    return step.screen.observe === null
        ? step
        : { ...step, effects: step.effects.filter((effect) => effect.kind !== "write_address") };
}

const OBSERVE_IGNORED_INPUTS: ReadonlySet<LoadedInput["kind"]> = new Set([
    "move",
    "result_ok",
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
    return screen.kind === "observe_waiting" ? onWaitingInput(screen, event) : quiet(screen);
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
            const opened = openedStream(STREAM_START, event.at);
            return {
                effects: opened.effects,
                screen: {
                    confirmingLeave: false,
                    countdown: null,
                    kind: "observe_waiting",
                    stream: opened.stream,
                },
            };
        }
        case "observe_answered":
        case "observe_lost": {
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
