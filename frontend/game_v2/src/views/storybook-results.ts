import {
    type MeldRecord,
    type PlayerState,
    type RoundEndResult,
    createInitialPlayerState,
    extractRoundEndResult,
    seatEntry,
} from "@/entities/table";
import { EVENT_TYPE, WIRE_KEY, parseReplayLine, parseRoundEnd } from "@/shared/protocol";

import { DRAW_RESULT_SOURCES } from "./storybook-results-draws";
import { type ResultSource, WIN_RESULT_SOURCES } from "./storybook-results-wins";

/**
 * The round results the board storybook shows over its board: each the wire round end of a generated replay fixture,
 * with the names of its round, its game's riichi stick value and the kan its ron robs, parsed and read as the table
 * reads it. A copy, so the storybook's chunk carries one line of each fixture rather than the whole file; a test fails
 * when a copy no longer reads as its fixture's round end does.
 */
const RESULT_SOURCES = [
    ...WIN_RESULT_SOURCES,
    ...DRAW_RESULT_SOURCES,
] as const satisfies readonly ResultSource[];

export type ResultStory = (typeof RESULT_SOURCES)[number]["key"];

export const RESULT_STORIES: readonly ResultStory[] = RESULT_SOURCES.map((source) => source.key);

function resultSource(story: ResultStory): ResultSource {
    const source = RESULT_SOURCES.find((candidate) => candidate.key === story);
    if (source === undefined) {
        throw new Error(`No result story ${story}`);
    }
    return source;
}

export function resultStoryLabel(story: ResultStory): string {
    return resultSource(story).label;
}

export interface ResultStoryTable {
    /** The replay fixture the story's round end comes from. */
    readonly fixture: string;
    readonly result: RoundEndResult;
    readonly players: readonly PlayerState[];
}

/** The robbed kan a story's source names, as its declarer's meld; none for a story robbing no kan. */
function robbedKan(source: ResultSource): MeldRecord | null {
    if (source.kanMeld === undefined) {
        return null;
    }
    const [error, line] = parseReplayLine(
        {
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.MELD,
            [WIRE_KEY.PACKED_MELD]: source.kanMeld,
        },
        "archive",
    );
    if (error !== null || line.type !== "meld") {
        throw new Error(`The ${source.key} story's kan does not read as a meld`, { cause: error });
    }
    return line;
}

export function resultStoryTable(story: ResultStory): ResultStoryTable {
    const source = resultSource(story);
    const event = parseRoundEnd(source.roundEnd);
    const kan = robbedKan(source);
    const players = source.names.map((name, seat) => ({
        ...createInitialPlayerState({
            isAiPlayer: false,
            name,
            score: seatEntry(event.scores, seat),
            seat,
        }),
        melds: kan !== null && kan.callerSeat === seat ? [kan] : [],
    }));
    return {
        fixture: source.fixture,
        players,
        result: extractRoundEndResult(event, {
            players,
            riichiStickValue: source.riichiStickValue,
        }),
    };
}
