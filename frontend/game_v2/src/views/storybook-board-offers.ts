import {
    type ActionKind,
    type ActionRank,
    DEFAULT_INPUT_SETTING,
    type DecisionAction,
    type DecisionView,
    type Offer,
    type PlayCommand,
} from "@/entities/client";
import { assertNever } from "@/shared/lib";

export const STORY_OFFERS = [
    "none",
    "five",
    "no_chi",
    "call",
    "riichi",
    "kita_turn",
    "bank",
] as const;

export type StoryOffers = (typeof STORY_OFFERS)[number];

export const STORY_OFFER_LABELS: Readonly<Record<StoryOffers, string>> = {
    bank: "Offers: turn in bank",
    call: "Offers: kan, pon and two chis",
    five: "Offers: five on a discard",
    kita_turn: "Offers: tsumo, riichi, kita and kan",
    no_chi: "Offers: ron, pon and kan",
    none: "No offers",
    riichi: "Offers: riichi pressed",
};

export function parseStoryOffers(value: string | null): StoryOffers {
    return STORY_OFFERS.find((offers) => offers === value) ?? "none";
}

/** A control of the story's offers: what it answers with and how it ranks, its label and preview faces. */
interface StoryOffer {
    readonly command: PlayCommand;
    readonly rank: ActionRank;
    readonly kind: ActionKind;
    readonly label: string;
    readonly pressed?: boolean;
}

function storyControl({ command, kind, label, pressed, rank }: StoryOffer): DecisionAction {
    return {
        command,
        keyCode: null,
        kind,
        label,
        picked: false,
        pressed: pressed ?? null,
        rank,
        tiles: [],
    };
}

function choosing(offer: Offer): PlayCommand {
    return { intent: { offer, type: "choose" }, kind: "intent" };
}

/** A played board's hand input, so a board with offers keeps a played board's row (its furiten slot included). */
export const PLAYED_HAND = { onTile: () => {}, tileAction: "discard" } as const;

/** A discarded 3m's offers: a win, three meld calls and a pass. */
function fiveOffers(): DecisionView {
    const tileId = 8;
    return {
        actions: [
            storyControl({
                command: choosing({ kind: "ron" }),
                kind: "ron",
                label: "Ron",
                rank: "win",
            }),
            storyControl({
                command: choosing({ kind: "pon", pair: [9, 10], tileId }),
                kind: "pon",
                label: "Pon",
                rank: "call",
            }),
            storyControl({
                command: choosing({ kanType: "open", kind: "kan", tileId }),
                kind: "kan",
                label: "Kan",
                rank: "call",
            }),
            storyControl({
                command: { kind: "pick_meld", meld: "chi", waitId: 1 },
                kind: "chi",
                label: "Chii",
                rank: "call",
            }),
            storyControl({
                command: { intent: { type: "pass" }, kind: "intent" },
                kind: "pass",
                label: "Pass",
                rank: "pass",
            }),
        ],
        countdown: {
            clock: { bankSeconds: 20, baseSeconds: 5, inBank: false },
            kind: "running",
            move: "call",
            secondsLeft: 25,
        },
        decisionStanding: "open",
        input: DEFAULT_INPUT_SETTING,
        openWaitId: null,
    };
}

function callOffers(): DecisionView {
    const five = fiveOffers();
    return {
        ...five,
        actions: five.actions.slice(1),
    };
}

/** A turn's riichi toggle, pressed, with its base and bank: the widest control the band takes beside the timer. */
function riichiOffer(): DecisionView {
    return {
        actions: [
            storyControl({
                command: { kind: "toggle_riichi_pick" },
                kind: "riichi",
                label: "Riichi",
                pressed: true,
                rank: "call",
            }),
        ],
        countdown: {
            clock: { bankSeconds: 20, baseSeconds: 5, inBank: false },
            kind: "running",
            move: "turn",
            secondsLeft: 25,
        },
        decisionStanding: "open",
        input: DEFAULT_INPUT_SETTING,
        openWaitId: null,
    };
}

function offersWithoutChi(): DecisionView {
    const five = fiveOffers();
    return { ...five, actions: five.actions.filter(({ kind }) => kind !== "chi") };
}

const NORTH_TILE = 120;

function kitaTurnOffers(): DecisionView {
    const riichi = riichiOffer();
    return {
        ...riichi,
        actions: [
            storyControl({
                command: choosing({ kind: "tsumo" }),
                kind: "tsumo",
                label: "Tsumo",
                rank: "win",
            }),
            ...riichi.actions,
            storyControl({
                command: choosing({ kind: "nuki", tileId: NORTH_TILE }),
                kind: "nuki",
                label: "Kita",
                rank: "call",
            }),
            storyControl({
                command: choosing({ kanType: "closed", kind: "kan", tileId: 0 }),
                kind: "kan",
                label: "Kan",
                rank: "call",
            }),
        ],
    };
}

/** A turn whose base time ran out, its bank draining, with a tsumo, a kan and riichi to take. */
function bankOffers(): DecisionView {
    return {
        actions: [
            storyControl({
                command: choosing({ kind: "tsumo" }),
                kind: "tsumo",
                label: "Tsumo",
                rank: "win",
            }),
            storyControl({
                command: choosing({ kanType: "closed", kind: "kan", tileId: 0 }),
                kind: "kan",
                label: "Kan",
                rank: "call",
            }),
            storyControl({
                command: { kind: "toggle_riichi_pick" },
                kind: "riichi",
                label: "Riichi",
                pressed: false,
                rank: "call",
            }),
        ],
        countdown: {
            clock: { bankSeconds: 8, baseSeconds: 0, inBank: true },
            kind: "running",
            move: "turn",
            secondsLeft: 8,
        },
        decisionStanding: "open",
        input: DEFAULT_INPUT_SETTING,
        openWaitId: null,
    };
}

/** The decision a story's `?offers=` shows over its board, if any. */
export function storyOffers(offers: StoryOffers): DecisionView | null {
    switch (offers) {
        case "five": {
            return fiveOffers();
        }
        case "call": {
            return callOffers();
        }
        case "riichi": {
            return riichiOffer();
        }
        case "no_chi": {
            return offersWithoutChi();
        }
        case "kita_turn": {
            return kitaTurnOffers();
        }
        case "bank": {
            return bankOffers();
        }
        case "none": {
            return null;
        }
        default: {
            return assertNever(offers);
        }
    }
}
