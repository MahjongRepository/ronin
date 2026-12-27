import { type TileFace } from "@ronin/shared/tile-faces";

import {
    type ChooseStep,
    type ExploreRow,
    type LessonContent,
    type LessonStep,
    type PickStep,
    type ShownHand,
    type StepTexts,
    isTask,
} from "@/learn/lesson-state";
import { type TileRow, parseTileRow, parseTiles } from "@/learn/tile-notation";

const CLOSING_QUESTIONS = 3;
const GROUPED_LINE = 8;
const HAND_SIZE = 13;
const MOST_GROUPS = 5;
const RECAP = "# Recap";

interface Line {
    readonly at: number;
    readonly text: string;
}

interface Section {
    readonly heading: Line;
    readonly lines: readonly Line[];
}

interface TileLine {
    readonly isTapped: boolean;
    readonly label: string;
    readonly row: TileRow;
}

interface Answer {
    readonly isRight: boolean;
    readonly name: string;
    readonly text: string;
}

interface Task {
    readonly answers: readonly Answer[];
    readonly done: string;
    readonly heading: Line;
    readonly texts: StepTexts;
    readonly tiles: TileLine | null;
}

function fail({ at }: Line, reason: string): never {
    throw new Error(`line ${at}: ${reason}`);
}

function typeset(text: string): string {
    return text
        .replaceAll("<wbr>", "\u200B")
        .replaceAll(
            /(?<number>\d,?) (?=(?:\d, )*(?:\d )?(?:ман|пин|соу)(?!\p{L}))/gu,
            "$<number>\u00A0",
        )
        .replaceAll(/(?<number>\d)(?=[萬筒索])/g, "$<number>\u2060");
}

function sectionsAt(prefix: string, lines: readonly Line[]): readonly Section[] {
    const starts = lines.flatMap(({ text }, index) => (text.startsWith(prefix) ? [index] : []));
    return starts.flatMap((start, order) => {
        const heading = lines[start];
        return heading === undefined
            ? []
            : [{ heading, lines: lines.slice(start + 1, starts[order + 1]) }];
    });
}

function takeOne<Value>(found: readonly Value[], heading: Line, what: string): Value {
    const [only, ...more] = found;
    return only === undefined || more.length > 0
        ? fail(heading, `needs one ${what}, has ${found.length}`)
        : only;
}

function matches(
    lines: readonly Line[],
    pattern: RegExp,
): readonly Readonly<Partial<Record<string, string>>>[] {
    return lines.flatMap(({ text }) => {
        const groups = pattern.exec(text)?.groups;
        return groups === undefined ? [] : [groups];
    });
}

function parseTexts(heading: Line, lines: readonly Line[]): StepTexts {
    const notes = lines.filter(({ text }) => text.startsWith("> "));
    const paragraph = takeOne(
        lines.filter(({ text }) => !/^[-#>`]/.test(text)),
        heading,
        "paragraph",
    );
    return {
        ...(notes.length > 0 && {
            note: typeset(takeOne(notes, heading, "note").text.slice(2)),
        }),
        text: typeset(paragraph.text),
        title: typeset(heading.text.replace(/^#+ /, "")),
    };
}

function parseTileLine(heading: Line, lines: readonly Line[]): TileLine | null {
    const found = matches(lines, /^`(?<use>hand|tap) (?<notation>[^`]+)`(?: (?<label>.+))?$/);
    if (found.length === 0) {
        return null;
    }
    const { label = "", notation = "", use } = takeOne(found, heading, "line of tiles");
    const row = parseTileRow(notation) ?? fail(heading, `cannot read the tiles "${notation}"`);
    const { groupSizes = [], tiles, wrap = GROUPED_LINE } = row;
    const longestLine = Math.max(wrap, tiles.length - wrap);
    if (groupSizes.length > MOST_GROUPS || (groupSizes.length > 0 && longestLine > GROUPED_LINE)) {
        fail(heading, `at most ${MOST_GROUPS} groups, ${GROUPED_LINE} tiles before and after "/"`);
    }
    return { isTapped: use === "tap", label: typeset(label), row };
}

function claimTiles(
    faces: readonly TileFace[],
    groups: readonly (readonly TileFace[])[],
): readonly (readonly number[])[] | null {
    const free = new Set(faces.keys());
    const claimed = groups.map((group) =>
        group.map((face) => {
            const tile = [...free].find((index) => faces[index] === face) ?? -1;
            free.delete(tile);
            return tile;
        }),
    );
    return free.size > 0 || claimed.flat().includes(-1) ? null : claimed;
}

function wrongParts(answers: readonly Answer[], items: readonly (readonly number[])[]) {
    return answers.flatMap(({ isRight, text }, answer) =>
        isRight ? [] : [{ items: items[answer] ?? [], reason: text }],
    );
}

function rightItems(answers: readonly Answer[], items: readonly (readonly number[])[]) {
    return answers.flatMap(({ isRight }, answer) => (isRight ? (items[answer] ?? []) : []));
}

function handOf(heading: Line, { row: { tiles } }: TileLine): readonly TileFace[] {
    return tiles.length === HAND_SIZE
        ? tiles
        : fail(heading, `a hand has ${HAND_SIZE} tiles, not ${tiles.length}`);
}

function parsePick(task: Task, groups: readonly (readonly TileFace[])[]): PickStep {
    const { answers, done, heading, texts, tiles } = task;
    const tapped = tiles?.isTapped === true ? tiles : null;
    const drawn = tapped?.row.drawn ?? null;
    if (tiles !== null && (tapped === null || drawn !== null)) {
        handOf(heading, tiles);
    }
    const faces =
        tapped === null ? groups.flat() : [...tapped.row.tiles, ...(drawn === null ? [] : [drawn])];
    const items =
        claimTiles(faces, groups) ?? fail(heading, "the answers do not cover the tiles to tap");
    return {
        ...texts,
        answers: rightItems(answers, items),
        done,
        faces,
        kind: "pick",
        parts: wrongParts(answers, items),
        ...(tapped?.row.wrap !== undefined && { facesWrap: tapped.row.wrap }),
        ...(tiles?.row.groupSizes !== undefined && { groupSizes: tiles.row.groupSizes }),
        ...(drawn !== null && { isLastDrawn: true }),
        ...(tiles !== null &&
            tapped === null && { hand: tiles.row.tiles, handWrap: tiles.row.wrap }),
    };
}

function parseChoose({ answers, done, heading, texts, tiles }: Task): ChooseStep {
    const drawn = tiles?.row.drawn ?? null;
    if (tiles === null || tiles.isTapped || drawn === null || tiles.label === "") {
        return fail(heading, "needs `hand … + tile` with a label after it");
    }
    const items = answers.map((_answer, option) => [option]);
    return {
        ...texts,
        answers: rightItems(answers, items),
        done,
        hand: handOf(heading, tiles),
        kind: "choose",
        lastTile: { face: drawn, label: tiles.label },
        options: answers.map(({ name }) => name),
        parts: wrongParts(answers, items),
    };
}

function parseTask({ heading, lines }: Section, answers: readonly Answer[]): LessonStep {
    const right = answers.filter(({ isRight }) => isRight);
    const task: Task = {
        answers,
        done: takeOne(right, heading, "right answer").text,
        heading,
        texts: parseTexts(heading, lines),
        tiles: parseTileLine(heading, lines),
    };
    const groups = answers.flatMap(({ name }) => {
        const tiles = parseTiles(name);
        return tiles === null ? [] : [tiles];
    });
    if (groups.length === 0) {
        return parseChoose(task);
    }
    return groups.length === answers.length
        ? parsePick(task, groups)
        : fail(heading, "some answers are not tiles");
}

function parseExploreRow(
    heading: Line,
    { label = "", named = "", notation = "" }: Readonly<Partial<Record<string, string>>>,
): ExploreRow {
    const faces = parseTiles(notation) ?? fail(heading, `cannot read the tiles "${notation}"`);
    return named.includes("{tile}")
        ? { faces, label: typeset(label), named: typeset(named) }
        : fail(heading, `"${named}" does not name its {tile}`);
}

function parseShownHand({ heading, lines }: Section): ShownHand {
    const { text, title } = parseTexts(heading, lines);
    const tiles = parseTileLine(heading, lines);
    if (tiles?.row.tiles.length !== HAND_SIZE + 1) {
        return fail(heading, `a complete hand has ${HAND_SIZE + 1} tiles`);
    }
    return { about: text, faces: tiles.row.tiles, name: title };
}

function checkLines(lines: readonly Line[]): void {
    const known =
        /^(?:### .|> .|`(?:hand|tap) [^`]+`(?: .|$)|- \[[ x]\] .+?: .|- \d\S* .+?: .|[^-#>`])/;
    for (const line of lines) {
        if (!known.test(line.text) || /<(?!wbr>)/.test(line.text)) {
            fail(line, `cannot read "${line.text}"`);
        }
    }
}

function parseStep(section: Section): LessonStep {
    const { heading, lines } = section;
    checkLines(lines);
    const answers = matches(lines, /^- \[(?<mark>[ x])\] (?<name>.+?): (?<text>.+)$/).map(
        ({ mark, name = "", text = "" }) => ({
            isRight: mark === "x",
            name: typeset(name),
            text: typeset(text),
        }),
    );
    if (answers.length > 0) {
        return parseTask(section, answers);
    }
    const rows: readonly ExploreRow[] = matches(
        lines,
        /^- (?<notation>\d\S*) (?<label>.+?): (?<named>.+)$/,
    ).map((row) => parseExploreRow(heading, row));
    if (rows.length > 0) {
        return { ...parseTexts(heading, lines), kind: "explore", rows };
    }
    const hands = sectionsAt("### ", lines);
    const intro = lines.slice(
        0,
        lines.findIndex(({ text }) => text.startsWith("### ")),
    );
    return hands.length === 0
        ? fail(heading, "needs answers, rows of tiles or hands")
        : { ...parseTexts(heading, intro), hands: hands.map(parseShownHand), kind: "show" };
}

function markClosing(steps: readonly LessonStep[], recap: Line): readonly LessonStep[] {
    const first = steps.length - CLOSING_QUESTIONS;
    return steps.map((step, index) => {
        if (index < first) {
            return step;
        }
        return isTask(step)
            ? { ...step, isClosing: true }
            : fail(recap, `the last ${CLOSING_QUESTIONS} steps must be questions`);
    });
}

export function parseLesson(source: string): LessonContent {
    const lines = source
        .split("\n")
        .map((text, index) => ({ at: index + 1, text: text.trimEnd() }))
        .filter(({ text }) => text !== "");
    const recapAt = lines.findIndex(({ text }) => text === RECAP);
    const recap = lines[recapAt];
    if (recap === undefined || lines[0]?.text.startsWith("## ") !== true) {
        throw new Error(`a lesson starts with a "## " step and ends with "${RECAP}"`);
    }
    return {
        recap: lines
            .slice(recapAt + 1)
            .map((line) =>
                line.text.startsWith("- ")
                    ? typeset(line.text.slice(2))
                    : fail(line, "the recap is a list"),
            ),
        steps: markClosing(sectionsAt("## ", lines.slice(0, recapAt)).map(parseStep), recap),
    };
}
