import {
    type BoardCallouts,
    type BoardDisplayState,
    type BoardMotionCue,
    type CalloutKind,
    SEAT_POSITIONS,
    boardCallouts,
} from "@/entities/table";
import { FOUR_PLAYER } from "@/shared/game-mode";

/** Every call the board shows, one of which the story may show at every seat at once. */
const CALLOUT_KINDS: readonly CalloutKind[] = [
    "ron",
    "tsumo",
    "pon",
    "chi",
    "kan",
    "riichi",
    "kyuushu",
];

/**
 * The calls a story shows at once: one kind at every seat, a different call at every seat, or a triple ron, whose
 * three claimants are every seat but the one whose river holds the latest discard.
 */
export const STORY_CALLS = [...CALLOUT_KINDS, "every", "triple_ron"] as const;

export type StoryCall = (typeof STORY_CALLS)[number];

export const STORY_CALL_LABELS: Readonly<Record<StoryCall, string>> = {
    chi: "Call: chi",
    every: "Calls: one a seat",
    kan: "Call: kan",
    kyuushu: "Call: kyuushu",
    pon: "Call: pon",
    riichi: "Call: riichi",
    ron: "Call: ron",
    triple_ron: "Calls: triple ron",
    tsumo: "Call: tsumo",
};

/** A different call at each seat, bottom, right, top and left. */
const EVERY_CALL: readonly CalloutKind[] = ["riichi", "pon", "kan", "chi"];

/** The seat that discards a triple ron's tile where no river holds the latest discard: the left one. */
const DEFAULT_DISCARDER = 3;

export interface StoryRiichiSticks {
    readonly laid: number;
    readonly cue: BoardMotionCue;
}

export const STICKS_CLEARED: BoardMotionCue = { mode: "reset", sequence: 0 };

export function nextStickLaid(sticks: StoryRiichiSticks): StoryRiichiSticks {
    const allLaid = sticks.laid === SEAT_POSITIONS.length;
    return {
        cue: { mode: allLaid ? "reset" : "step", sequence: sticks.cue.sequence + 1 },
        laid: allLaid ? 0 : sticks.laid + 1,
    };
}

export function withStoryRiichiSticks(
    state: BoardDisplayState,
    sticks: StoryRiichiSticks | null,
): BoardDisplayState {
    if (sticks === null) {
        return state;
    }
    const [bottom, right, top, left] = state.nameplates;
    return {
        ...state,
        nameplates: [
            { ...bottom, isRiichi: sticks.laid > 0 },
            { ...right, isRiichi: sticks.laid > 1 },
            { ...top, isRiichi: sticks.laid > 2 },
            { ...left, isRiichi: sticks.laid > 3 },
        ],
    };
}

export function parseStoryCall(value: string | null): StoryCall | null {
    return STORY_CALLS.find((call) => call === value) ?? null;
}

/** The seat whose river holds the table's latest discard, else the left one. */
export function discarderSeat(state: BoardDisplayState): number {
    const seat = state.players.findIndex((player) =>
        player.discards.some((tile) => tile.last === true),
    );
    return seat === -1 ? DEFAULT_DISCARDER : seat;
}

function storyCalls(
    call: StoryCall,
    state: BoardDisplayState,
): readonly { readonly kind: CalloutKind; readonly seat: number }[] {
    if (call === "every") {
        return EVERY_CALL.map((kind, seat) => ({ kind, seat }));
    }
    const seats = SEAT_POSITIONS.map((_position, seat) => seat);
    if (call === "triple_ron") {
        const discarder = discarderSeat(state);
        return seats.filter((seat) => seat !== discarder).map((seat) => ({ kind: "ron", seat }));
    }
    return seats.map((seat) => ({ kind: call, seat }));
}

/** The story's calls, which the storybook's stylesheet holds still so they can be read and measured. */
export function storyCallouts(
    call: StoryCall | null,
    state: BoardDisplayState,
): BoardCallouts | null {
    if (call === null) {
        return null;
    }
    return {
        announced: true,
        items: boardCallouts(storyCalls(call, state), 0, FOUR_PLAYER),
        key: call,
    };
}
