import { type ReplayEvent } from "@/entities/table";
import { type SeatControlLine } from "@/shared/protocol";

/** What each timeline entry shows: its replay event, or a seat control line. */
export type StepEvent = ReplayEvent | SeatControlLine;

/**
 * One stop of a replay: it shows the table after entry `stateIndex - 1` (the timeline state `stateIndex`), stops on
 * the move at entry `moveEntry` and tells what entries `firstEntry` to `stateIndex - 1` did.
 */
export interface ActionStep {
    readonly firstEntry: number;
    readonly moveEntry: number;
    readonly stateIndex: number;
}

/**
 * Bookkeeping that belongs to the move before it: a new dora, the riichi stick of the discard just passed, the pao the
 * call just made.
 */
const TRAILING_TYPES: ReadonlySet<StepEvent["type"]> = new Set([
    "dora_revealed",
    "pao_assigned",
    "riichi_declared",
]);

/** Annotations, which a move's stop tells but never stop on: the game start, a seat changing hands. */
const ANNOTATION_TYPES: ReadonlySet<StepEvent["type"]> = new Set([
    "game_started",
    "ai_replacement",
    "human_return",
]);

function isAnnotation(event: StepEvent): boolean {
    return ANNOTATION_TYPES.has(event.type);
}

/** Whether the event is bookkeeping of the move before it: a new dora, an accepted riichi, a deal's first draw. */
function isTrailing(event: StepEvent, previousUnannotated: StepEvent | null): boolean {
    return (
        TRAILING_TYPES.has(event.type) ||
        (event.type === "draw" && previousUnannotated?.type === "round_started")
    );
}

function extendLastStep(steps: ActionStep[], stateIndex: number): void {
    const last = steps.at(-1);
    if (last !== undefined) {
        steps[steps.length - 1] = { ...last, stateIndex };
    }
}

/**
 * A replay's stops: one per move (a deal with its first draw, a draw, a discard with the riichi it declared, a call, a
 * kan declared open to chankan, a round's result, the game's end), each running through the bookkeeping after it
 * (annotations between included) and telling the annotations before it. Entries after the last move join the last
 * stop.
 */
export function buildActionSteps(events: readonly StepEvent[]): ActionStep[] {
    const steps: ActionStep[] = [];
    let previous: StepEvent | null = null;
    for (const [index, event] of events.entries()) {
        if (!isAnnotation(event)) {
            if (isTrailing(event, previous)) {
                extendLastStep(steps, index + 1);
            } else {
                const firstEntry = steps.at(-1)?.stateIndex ?? 0;
                steps.push({ firstEntry, moveEntry: index, stateIndex: index + 1 });
            }
            previous = event;
        }
    }
    extendLastStep(steps, events.length);
    return steps;
}
