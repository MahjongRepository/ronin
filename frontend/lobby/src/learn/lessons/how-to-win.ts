import { isRedFive } from "@ronin/shared/flat-tile";
import { TILE_FACES, type TileFace } from "@ronin/shared/tile-faces";

import { type LessonStep } from "@/learn/lesson-state";

function suitFaces(suit: string): readonly TileFace[] {
    return TILE_FACES.filter((face) => face.endsWith(suit) && !isRedFive(face));
}

export const HOW_TO_WIN_STEPS: readonly LessonStep[] = [
    {
        kind: "explore",
        rows: [
            {
                faces: suitFaces("m"),
                label: "how_to_win.tiles.characters",
                named: "how_to_win.tiles.named_character",
            },
            {
                faces: suitFaces("p"),
                label: "how_to_win.tiles.circles",
                named: "how_to_win.tiles.named_circle",
            },
            {
                faces: suitFaces("s"),
                label: "how_to_win.tiles.bamboo",
                named: "how_to_win.tiles.named_bamboo",
            },
            {
                faces: suitFaces("z"),
                label: "how_to_win.tiles.honors",
                named: "how_to_win.tiles.named_honor",
            },
        ],
        text: "how_to_win.tiles.text",
        title: "how_to_win.tiles.title",
    },
    {
        answers: [3, 4, 5],
        done: "how_to_win.sequence.done",
        faces: ["1m", "8m", "9m", "4p", "5p", "6p", "6s", "1z", "2z", "3z"],
        kind: "pick",
        parts: [
            { reason: "how_to_win.sequence.wraps_around", tiles: [0, 1, 2] },
            { reason: "how_to_win.sequence.other_suit", tiles: [6] },
            { reason: "how_to_win.sequence.honors", tiles: [7, 8, 9] },
        ],
        text: "how_to_win.sequence.text",
        title: "how_to_win.sequence.title",
    },
    {
        answers: [6, 7, 8],
        done: "how_to_win.triplet.done",
        faces: ["5m", "3p", "3p", "4p", "5p", "5s", "9s", "9s", "9s"],
        kind: "pick",
        parts: [
            { reason: "how_to_win.triplet.other_suits", tiles: [0, 4, 5] },
            { reason: "how_to_win.triplet.pair", tiles: [1, 2] },
            { reason: "how_to_win.triplet.sequence", tiles: [3] },
        ],
        text: "how_to_win.triplet.text",
        title: "how_to_win.triplet.title",
    },
    {
        answers: [0, 1],
        done: "how_to_win.hand.done",
        faces: ["4m", "4m", "6m", "7m", "8m", "3p", "4p", "5p", "5s", "6s", "7s", "7z", "7z", "7z"],
        kind: "pick",
        parts: [
            { reason: "how_to_win.hand.sequence", tiles: [2, 3, 4] },
            { reason: "how_to_win.hand.sequence", tiles: [5, 6, 7] },
            { reason: "how_to_win.hand.sequence", tiles: [8, 9, 10] },
            { reason: "how_to_win.hand.triplet", tiles: [11, 12, 13] },
        ],
        text: "how_to_win.hand.text",
        title: "how_to_win.hand.title",
    },
];
