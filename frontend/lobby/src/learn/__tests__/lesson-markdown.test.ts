import { LOCALES } from "@ronin/shared/locale";
import { isTileFace } from "@ronin/shared/tile-faces";
import { describe, expect, it } from "vitest";

import { COURSES } from "@/learn/courses";
import { parseLesson } from "@/learn/lesson-markdown";

const LESSONS = COURSES.flatMap(({ lessons = [] }) =>
    lessons.flatMap(({ id, source }) => (source === undefined ? [] : [{ id, source }])),
);

const QUESTION = `## Question

Which one?

- [ ] 1z: No.
- [x] 2z: Yes.
`;

function lessonWith(step: string): string {
    return `${step}\n${QUESTION.repeat(3)}\n# Recap\n\n- Done.\n`;
}

function withoutTexts(source: string): unknown {
    return JSON.parse(
        JSON.stringify(parseLesson(source), (_key, value: unknown) =>
            typeof value === "string" && !isTileFace(value) ? "text" : value,
        ),
    );
}

describe("parseLesson", () => {
    it.each(LESSONS)(
        "reads $id with the same tiles and answers in every language",
        ({ source }) => {
            const [first, ...others] = LOCALES.map((locale) => withoutTexts(source[locale]));

            for (const other of others) {
                expect(other).toEqual(first);
            }
        },
    );

    it("finds the tiles of an answer that lie apart in the row", () => {
        const step = "## Fives\n\nTap.\n\n`tap 5m345p5s`\n\n- [ ] 5m5p5s: No.\n- [x] 34p: Yes.\n";

        expect(parseLesson(lessonWith(step)).steps[0]).toMatchObject({
            answers: [1, 2],
            faces: ["5m", "3p", "4p", "5p", "5s"],
            parts: [{ items: [0, 3, 4], reason: "No." }],
        });
    });

    it("reads the spaces in a row of tiles as the borders of its groups", () => {
        const step =
            "## Pair\n\nTap.\n\n`tap 345m 88m / 777z`\n\n- [ ] 345m777z: No.\n- [x] 88m: Yes.\n";

        expect(parseLesson(lessonWith(step)).steps[0]).toMatchObject({
            answers: [3, 4],
            facesWrap: 5,
            groupSizes: [3, 2, 3],
        });
    });

    it("shows a call as the hand it leaves, the new group beside the earlier one", () => {
        const step =
            "## Pon\n\nChoose.\n\n`hand 22m45p / 66777z4z + 6z | 6'78s` From the right\n\n" +
            "- [ ] Pass: No.\n- [x] Pon | 66'6z: Yes.\n";

        expect(parseLesson(lessonWith(step)).steps[0]).toMatchObject({
            hand: { called: [{ taken: 0 }], wrap: 4 },
            options: [
                { label: "Pass" },
                {
                    label: "Pon",
                    leadsTo: {
                        called: [
                            { faces: ["6z", "6z", "6z"], taken: 1 },
                            { faces: ["6s", "7s", "8s"], taken: 0 },
                        ],
                        tiles: ["2m", "2m", "4p", "5p", "7z", "7z", "7z", "4z"],
                        wrap: 4,
                    },
                },
            ],
        });
    });

    it("reads the tiles to tap in a row of discards, with the riichi tile and the hand", () => {
        const step =
            "## Discards\n\nTap.\n\n`tap discards 1z9m'2z1z` Yours\n\n`hand 123456789m1234p + 9m` Drawn\n\n- [ ] 1z1z2z: No.\n- [x] 9m: Yes.\n";

        expect(parseLesson(lessonWith(step)).steps[0]).toMatchObject({
            answers: [1],
            discards: { label: "Yours", riichi: 1 },
            faces: ["1z", "9m", "2z", "1z"],
            lastTile: { face: "9m", label: "Drawn" },
            parts: [{ items: [0, 3, 2] }],
        });
    });

    it("reads labeled tiles and a table beside answers in words, without a hand", () => {
        const step =
            "## Pay\n\nWho?\n\n`shown 4p` Indicator\n\n| You | Left |\n|---|---|\n| 1 | 2 |\n\n- [x] You: Yes.\n- [ ] Left: No.\n";

        expect(parseLesson(lessonWith(step)).steps[0]).toMatchObject({
            kind: "choose",
            options: [{ label: "You" }, { label: "Left" }],
            shown: [{ faces: ["4p"], label: "Indicator" }],
            table: [
                { heading: "You", value: "1" },
                { heading: "Left", value: "2" },
            ],
        });
    });

    it.each([
        ["a table with a missing cell", "| You | Left |\n|---|---|\n| 1 |\n\n- [x] You: Yes."],
        ["a tile no answer explains", "`tap 123m`\n\n- [x] 12m: Yes."],
        ["no right answer", "- [ ] 12m: No."],
        ["a tile that does not exist", "- [ ] 8z: No.\n- [x] 1m: Yes."],
        ["a hand of twelve tiles", "`hand 123456789m123p`\n\n- [x] 1m: Yes."],
        [
            "groups too wide for a phone",
            "`tap 123m 456p 789s / 11z`\n\n- [x] 123m456p789s11z: Yes.",
        ],
        [
            "a sequence taken from anyone but the left player",
            "`tap 11234567899m | 67'8s`\n\n- [x] 11234567899m: Yes.",
        ],
        [
            "a call with tiles the hand lacks",
            "`hand 1234567891234m + 5p` Left\n\n- [x] Pon | 5'55p: Yes.",
        ],
        [
            "a tile kept after a call without its discard",
            "`tap 1122334455m | 6'78s`\n\n- [x] 1122334455m: Yes.",
        ],
        ["two rows to tap", "`tap discards 1m` Yours\n\n`tap 1m`\n\n- [x] 1m: Yes."],
        ["two riichi tiles", "`discards 1m'2m'` Yours\n\n`tap 1m`\n\n- [x] 1m: Yes."],
        ["a line in no known form", "- [] 1m: No.\n- [x] 2m: Yes."],
    ])("refuses %s", (_mistake, answers) => {
        expect(() => parseLesson(lessonWith(`## Step\n\nTap.\n\n${answers}\n`))).toThrow(
            /^line \d+: /,
        );
    });
});
