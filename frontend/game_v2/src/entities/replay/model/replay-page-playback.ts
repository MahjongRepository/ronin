import { moveSoundCues } from "@/entities/client";
import { type ReplayMoves, replayMoves } from "@/entities/replay/lib/replay-display";
import { callsAt, stopAt, tableAt } from "@/entities/replay/model/navigation-index";
import {
    autoplayDelayMs,
    autoplayStep,
    hasUnreadResult,
    isPauseStop,
    observeMoveAt,
    observedResultHold,
} from "@/entities/replay/model/replay-autoplay";
import { type CallMove, shownReplayCall } from "@/entities/replay/model/replay-calls";
import {
    type ReplayCursor,
    newestStopCursor,
    nextCursor,
} from "@/entities/replay/model/replay-cursor";
import { reopenedStream, stickersAt } from "@/entities/replay/model/replay-page-observe-stream";
import {
    type LoadedReplayScreen,
    type LoadedStep,
    type PressInput,
    type PressPoint,
    type ReplayHold,
    type ReplayPageEffect,
    type ReplayScreen,
    type ResultInput,
    type StepDirection,
    type StepInput,
    type Timed,
    WRITE_ADDRESS,
    isSteppedOnto,
    quiet,
} from "@/entities/replay/model/replay-page-screen";
import { resultPanelWaitMs, resultPresentationAt } from "@/entities/replay/model/replay-result";
import { assertNever, holdWheel, wheelStep } from "@/shared/lib";

/** A held step button steps from its press, again after this delay, then every `HOLD_REPEAT_MS`. */
export const HOLD_DELAY_MS = 350;
export const HOLD_REPEAT_MS = 120;

export function movesOf({ replay, view }: LoadedReplayScreen): ReplayMoves {
    return replayMoves(replay.navigation, view.cursor, view.bottomSeat);
}

/** Where one step toward `direction` goes from the cursor shown; null where it cannot go on. */
function stepTarget(screen: LoadedReplayScreen, direction: StepDirection): ReplayCursor | null {
    return movesOf(screen)[direction];
}

/**
 * Whether the wheel steps toward `direction` from the screen shown: past the seating, where a step goes. A wheel that
 * would take none scrolls.
 */
export function canStep(screen: ReplayScreen, direction: StepDirection): boolean {
    return (
        screen.kind === "loaded" &&
        screen.observe === null &&
        !screen.seating &&
        stepTarget(screen, direction) !== null
    );
}

/** Whether the cursor shown is where a held step pauses: a result's page or the last stop. */
export function atPauseStop(screen: LoadedReplayScreen): boolean {
    return isPauseStop(screen.replay.navigation, screen.view.cursor);
}

/** A move from the cursor shown: where to, when, and whether calls it shows are announced (a single step's). */
type CursorMove = Omit<CallMove, "from">;

export const NO_POINTED_TILE = { armedTile: null, hoveredTile: null } as const;

/** Whether a move from `from` to `to` steps on to the next stop: the move that plays its sounds and stages a result. */
function stepsOn(from: ReplayCursor, to: ReplayCursor): boolean {
    return to.stop === from.stop + 1;
}

function steppedStopAfter(screen: LoadedReplayScreen, move: CursorMove): number | null {
    const from = screen.view.cursor;
    if (move.to.stop === from.stop) {
        return screen.steppedStop;
    }
    return stepsOn(from, move.to) ? move.to.stop : null;
}

function withCursor(screen: LoadedReplayScreen, move: CursorMove): LoadedReplayScreen {
    const { replay, shownCall, view } = screen;
    return {
        ...screen,
        ...NO_POINTED_TILE,
        repeatGuard: null,
        shownCall: shownReplayCall(replay, shownCall, { ...move, from: view.cursor }),
        steppedStop: steppedStopAfter(screen, move),
        view: { ...view, cursor: move.to },
    };
}

/**
 * What a move to `to` asks of the view: the address written, and, while the sound is on, the sounds of the move a
 * step on to the next stop makes. A jump, a step back or a turn of a result's page plays nothing.
 */
function moveEffects(screen: LoadedReplayScreen, to: ReplayCursor): readonly ReplayPageEffect[] {
    const from = screen.view.cursor;
    if (!screen.soundOn || !stepsOn(from, to)) {
        return [WRITE_ADDRESS];
    }
    const { calls, navigation, tables } = screen.replay;
    const before = stopAt(navigation, from.stop).stateIndex;
    const after = stopAt(navigation, to.stop).stateIndex;
    const cues = moveSoundCues(
        tableAt(tables, before),
        tableAt(tables, after),
        callsAt(calls, after),
    );
    return cues.length === 0 ? [WRITE_ADDRESS] : [WRITE_ADDRESS, { cues, kind: "play_sounds" }];
}

/** What becomes of the sounds a step on asked to play that have yet to sound, once the page moves on. */
export type PendingSounds = "land" | "drop" | "keep";

/**
 * What the page going from `shown` to `next` makes of the sounds still to sound: a saved replay's step on lands them at
 * once, so they never trail the new move's own; an observed game's keeps them on the table's pace, as a page turn or
 * a redraw does; any other move of the stop, the sound turned off or the replay gone drops them.
 */
export function pendingSoundsAfter(shown: ReplayScreen, next: ReplayScreen): PendingSounds {
    if (shown.kind !== "loaded" || next.kind !== "loaded" || !next.soundOn) {
        return "drop";
    }
    const from = shown.view.cursor;
    const to = next.view.cursor;
    if (stepsOn(from, to)) {
        return next.observe === null ? "land" : "keep";
    }
    return to.stop === from.stop ? "keep" : "drop";
}

export function withoutPressedStep(screen: LoadedReplayScreen): LoadedReplayScreen {
    return screen.pressedStep === null ? screen : { ...screen, pressedStep: null };
}

/**
 * Autoplay playing from the stop shown at `at`, the seating closed: a replay's next move armed at the stop's pace, an
 * observed game's as the table plays (`followed`).
 */
export function armed(screen: LoadedReplayScreen, at: number): LoadedReplayScreen {
    const { autoplay, observe, replay, view } = screen;
    const playing = { ...screen, seating: false };
    if (observe !== null) {
        return followedFrom(playing, at);
    }
    const dueAt = at + autoplayDelayMs(replay, view.cursor);
    return { ...playing, autoplay: { ...autoplay, dueAt, playing: true } };
}

export function followedFrom(screen: LoadedReplayScreen, at: number): LoadedReplayScreen {
    const { autoplay, replay, view } = screen;
    const resultHold = observedResultHold(replay.navigation, view.cursor, at);
    return followed({ ...screen, autoplay: { ...autoplay, resultHold } }, at);
}

/** How many stops an observed game may be behind its newest before the page goes straight there. */
export const OBSERVE_CATCH_UP_STOPS = 4;

/**
 * An observed game's autoplay at `at`: on to the next stop at once, past a result page once its hold is over or, with
 * the next deal there, once it was read, and straight to the newest stop from too far behind it with no result left to
 * read; at the newest it waits for the stream, or stops once the stream can bring no more.
 */
export function followed(screen: LoadedReplayScreen, at: number): LoadedReplayScreen {
    const { autoplay, replay, view } = screen;
    const shown = { at, hold: autoplay.resultHold };
    const newest = newestStopCursor(replay.navigation);
    if (
        newest !== null &&
        newest.stop - view.cursor.stop > OBSERVE_CATCH_UP_STOPS &&
        !hasUnreadResult(replay.navigation, view.cursor, shown)
    ) {
        return followedFrom(withCursor(screen, { announce: false, at, to: newest }), at);
    }
    if (nextCursor(replay.navigation, view.cursor) === null) {
        return awaitsStream(screen) ? waitingForStream(screen) : paused(screen);
    }
    const dueAt = observeMoveAt(replay.navigation, view.cursor, shown);
    return { ...screen, autoplay: { ...autoplay, dueAt, playing: true } };
}

/** Whether the replay may still grow: an observe stream that has neither ended nor gone. */
function awaitsStream({ observe }: LoadedReplayScreen): boolean {
    return observe !== null && !observe.ended && !observe.gone;
}

/** Autoplay playing with no move armed: waiting at the newest stop for the stream's next records. */
function waitingForStream(screen: LoadedReplayScreen): LoadedReplayScreen {
    return { ...screen, autoplay: { ...screen.autoplay, dueAt: null, playing: true } };
}

export function paused(screen: LoadedReplayScreen): LoadedReplayScreen {
    return screen.autoplay.playing
        ? { ...screen, autoplay: { ...screen.autoplay, dueAt: null, playing: false } }
        : screen;
}

export function unheld(screen: LoadedReplayScreen): LoadedReplayScreen {
    return screen.hold === null ? screen : { ...screen, hold: null };
}

/** A move the reader asked for, which stops autoplay and a held step button and closes the seating. */
export function moveTo(screen: LoadedReplayScreen, move: CursorMove): LoadedStep {
    return {
        effects: moveEffects(screen, move.to),
        screen: { ...withCursor(paused(unheld(screen)), move), seating: false },
    };
}

/**
 * Autoplay's switch: it plays only where a next step exists, or waits at the newest stop of a stream still growing, and
 * playing ends a hold.
 */
export function togglePlay(screen: LoadedReplayScreen, at: number): LoadedStep {
    if (screen.autoplay.playing) {
        return quiet(paused(screen));
    }
    if (stepTarget(screen, "next") === null) {
        return quiet(awaitsStream(screen) ? waitingForStream(unheld(screen)) : screen);
    }
    return quiet(armed(unheld(screen), at));
}

/** A step button's click: a keyboard's or an assistive technology's steps, the one ending a press is dropped. */
function onStepClick(screen: LoadedReplayScreen, direction: StepDirection, at: number): LoadedStep {
    const cleared = withoutPressedStep(screen);
    const target = screen.pressedStep === direction ? null : stepTarget(cleared, direction);
    return target === null ? quiet(cleared) : moveTo(cleared, { announce: true, at, to: target });
}

/** How near the last click a repeat of it lands (px). */
const REPEAT_REACH = 40;

/** Whether a press at `point` repeats the click a result was reached, turned or left by (`repeatGuard`). */
function isRepeat(
    { repeatGuard }: LoadedReplayScreen,
    { at, point }: { readonly at: number; readonly point: PressPoint | null },
): boolean {
    return (
        repeatGuard !== null &&
        point !== null &&
        at < repeatGuard.until &&
        Math.hypot(
            point.clientX - repeatGuard.point.clientX,
            point.clientY - repeatGuard.point.clientY,
        ) <= REPEAT_REACH
    );
}

/**
 * A click or a finger's tap on the table steps on as Next does, unless something the reader opened or lifted takes it:
 * a click beside a menu or the round list only closes it, one beside a lifted tile only puts the tile down. It never
 * steps on from a result, whose panel lets clicks through to the table until it opens; the one that reaches a result
 * guards the panel's buttons against its repeats until the panel has shown for a moment, so quick clicks never skip it.
 */
function onTableClick(
    shown: LoadedReplayScreen,
    { at, point }: { readonly at: number; readonly point: PressPoint },
): LoadedStep {
    const screen = withoutPressedStep(shown);
    if (screen.armedTile !== null) {
        return quiet({ ...screen, armedTile: null });
    }
    const opened =
        screen.roundListOpen || screen.toolsOpen || screen.wallOpen !== null || screen.settingsOpen;
    const held = opened || atPauseStop(screen) || isRepeat(screen, { at, point });
    const target = held || !canStep(screen, "next") ? null : stepTarget(screen, "next");
    if (target === null) {
        return quiet(screen);
    }
    const moved = moveTo(screen, { announce: true, at, to: target });
    const until = at + resultWaitMs(moved.screen) + RESULT_SHOWN_HOLD_MS;
    return atPauseStop(moved.screen)
        ? { ...moved, screen: { ...moved.screen, repeatGuard: { point, until } } }
        : moved;
}

/**
 * A result's page button or its OK, which steps on from its last page. Each brings another button, or the table, under
 * the pointer, so a double-click's second one is dropped.
 */
export function onResultInput(screen: LoadedReplayScreen, event: Timed<ResultInput>): LoadedStep {
    const { at, point } = event;
    const target =
        event.kind === "result_page"
            ? { ...screen.view.cursor, page: event.page }
            : stepTarget(screen, "next");
    if (target === null || isRepeat(screen, event)) {
        return quiet(screen);
    }
    const moved = moveTo(screen, { announce: event.kind === "result_ok", at, to: target });
    const repeatGuard = point === null ? null : { point, until: at + RESULT_SHOWN_HOLD_MS };
    return { ...moved, screen: { ...moved.screen, repeatGuard } };
}

/** A primary pointer's press of a step button: one step at once, then the hold repeating it after a delay. */
function onStepPress(
    screen: LoadedReplayScreen,
    { at, direction, primary }: Timed<PressInput>,
): LoadedStep {
    const cleared = withoutPressedStep(screen);
    const first = primary ? stepTarget(cleared, direction) : null;
    if (first === null) {
        return quiet(cleared);
    }
    const moved = moveTo(cleared, { announce: true, at, to: first });
    return {
        effects: moved.effects,
        screen: {
            ...moved.screen,
            hold: { direction, repeatAt: at + HOLD_DELAY_MS },
            pressedStep: direction,
        },
    };
}

/** The hold following its pointer: the repeat waits while it is off the button and goes on when it is back. */
function onHoldPointer(screen: LoadedReplayScreen, over: boolean, at: number): LoadedStep {
    const { hold } = screen;
    if (hold === null || (hold.repeatAt !== null) === over) {
        return quiet(screen);
    }
    return quiet({ ...screen, hold: { ...hold, repeatAt: over ? at + HOLD_REPEAT_MS : null } });
}

/** The hold's press ended, or was cancelled, after which no click follows it. */
function onHoldEnd(screen: LoadedReplayScreen, cancelled: boolean): LoadedStep {
    if (screen.hold === null) {
        return quiet(screen);
    }
    return quiet({ ...screen, hold: null, pressedStep: cancelled ? null : screen.pressedStep });
}

/** How long a result's page holds a turning wheel, or quick clicks on the table, once it shows. */
export const RESULT_SHOWN_HOLD_MS = 500;

/** How long the result's page shown waits before its panel opens: the board's wait for its result, on its first page. */
function resultWaitMs(screen: LoadedReplayScreen): number {
    const { observe, replay, view } = screen;
    const presentation = resultPresentationAt(replay, view.cursor, {
        observing: observe !== null,
        steppedOnto: isSteppedOnto(screen),
    });
    return resultPanelWaitMs(presentation, view.cursor.page === 0);
}

/**
 * A wheel turned toward a step that goes somewhere: a gesture steps once it has run far enough, then on a beat, and
 * holds each result page for `RESULT_SHOWN_HOLD_MS` once it shows, counting no distance, before it steps on as the wheel turns. It
 * never leaves the seating: a wheel is no click the browser lets a sound play after.
 */
function onWheel(screen: LoadedReplayScreen, deltaPx: number, at: number): LoadedStep {
    const target = screen.seating ? null : stepTarget(screen, deltaPx > 0 ? "next" : "prev");
    if (target === null) {
        return quiet(screen);
    }
    const { gesture, step } = wheelStep(screen.wheel, deltaPx, at);
    if (step === 0) {
        return quiet({ ...screen, wheel: gesture });
    }
    const moved = moveTo(screen, { announce: false, at, to: target });
    const wheel = atPauseStop(moved.screen)
        ? holdWheel(gesture, at + resultWaitMs(moved.screen) + RESULT_SHOWN_HOLD_MS)
        : gesture;
    return { effects: moved.effects, screen: { ...moved.screen, wheel } };
}

/** Autoplay's move on in a saved game: it pauses on a result's page and at the last stop. */
function autoplayTick(screen: LoadedReplayScreen, at: number): LoadedStep {
    const step = autoplayStep(screen.replay.navigation, screen.view.cursor);
    if (step === null) {
        return quiet(paused(screen));
    }
    const moved = withCursor(screen, { announce: true, at, to: step.cursor });
    return {
        effects: moveEffects(screen, step.cursor),
        screen: step.pause ? paused(moved) : armed(moved, at),
    };
}

/** Autoplay's move on in an observed game: it crosses the results. */
function observeTick(screen: LoadedReplayScreen, at: number): LoadedStep {
    const next = nextCursor(screen.replay.navigation, screen.view.cursor);
    if (next === null) {
        return quiet(followed(screen, at));
    }
    return {
        effects: moveEffects(screen, next),
        screen: armed(withCursor(screen, { announce: true, at, to: next }), at),
    };
}

function holdTick(screen: LoadedReplayScreen, hold: ReplayHold, at: number): LoadedStep {
    const target = atPauseStop(screen) ? null : stepTarget(screen, hold.direction);
    if (target === null) {
        return quiet(unheld(screen));
    }
    return {
        effects: moveEffects(screen, target),
        screen: {
            ...withCursor(screen, { announce: false, at, to: target }),
            hold: { ...hold, repeatAt: at + HOLD_REPEAT_MS },
        },
    };
}

/** The screen with a copy's notice gone once its time has come. */
function withoutPastTextCopy(screen: LoadedReplayScreen, at: number): LoadedReplayScreen {
    return screen.textCopy !== null && screen.textCopy.until <= at
        ? { ...screen, textCopy: null }
        : screen;
}

/**
 * A tick ends the hand copy's notice and the observe stream's stickers, opens a lost stream again, and moves
 * autoplay or repeats a held button, once each one's time has come; one before all of them does nothing.
 */
function onTick(shown: LoadedReplayScreen, at: number): LoadedStep {
    const notified = withoutPastTextCopy(shown, at);
    if (notified.observe === null) {
        return onPlaybackTick(notified, at);
    }
    const poll = reopenedStream(stickersAt(notified.observe, at), at);
    const stepped = onPlaybackTick(
        poll.stream === notified.observe ? notified : { ...notified, observe: poll.stream },
        at,
    );
    return { effects: [...poll.effects, ...stepped.effects], screen: stepped.screen };
}

/** A tick's autoplay move or held button's repeat, once its time has come. */
function onPlaybackTick(screen: LoadedReplayScreen, at: number): LoadedStep {
    const { autoplay, hold } = screen;
    if (autoplay.dueAt !== null && autoplay.dueAt <= at) {
        return screen.observe === null ? autoplayTick(screen, at) : observeTick(screen, at);
    }
    if (hold !== null && hold.repeatAt !== null && hold.repeatAt <= at) {
        return holdTick(screen, hold, at);
    }
    return quiet(screen);
}

export function stepInput(screen: LoadedReplayScreen, event: Timed<StepInput>): LoadedStep {
    switch (event.kind) {
        case "step_click": {
            return onStepClick(screen, event.direction, event.at);
        }
        case "table_click": {
            return onTableClick(screen, event);
        }
        case "step_press": {
            return onStepPress(screen, event);
        }
        case "hold_pointer": {
            return onHoldPointer(screen, event.over, event.at);
        }
        case "hold_end": {
            return onHoldEnd(screen, event.cancelled);
        }
        case "wheel": {
            return onWheel(screen, event.deltaPx, event.at);
        }
        case "tick": {
            return onTick(screen, event.at);
        }
        default: {
            return assertNever(event);
        }
    }
}
