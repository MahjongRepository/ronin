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

    it.each([
        ["a tile no answer explains", "`tap 123m`\n\n- [x] 12m: Yes."],
        ["no right answer", "- [ ] 12m: No."],
        ["a tile that does not exist", "- [ ] 8z: No.\n- [x] 1m: Yes."],
        ["a hand of twelve tiles", "`hand 123456789m123p`\n\n- [x] 1m: Yes."],
        ["a line in no known form", "- [] 1m: No.\n- [x] 2m: Yes."],
    ])("refuses %s", (_mistake, answers) => {
        expect(() => parseLesson(lessonWith(`## Step\n\nTap.\n\n${answers}\n`))).toThrow(
            /^line \d+: /,
        );
    });
});
