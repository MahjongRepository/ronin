import { type TileFace } from "@ronin/shared/tile-faces";

import {
    type ChooseOption,
    type ChooseStep,
    type DiscardRow,
    type ExploreRow,
    type HeldTiles,
    type LabeledTiles,
    type LastTile,
    type LessonContent,
    type LessonStep,
    type PickStep,
    type ShownHand,
    type StepTexts,
    type TableColumn,
    isTask,
} from "@/learn/lesson-state";
import {
    type TileRow,
    parseCalledGroup,
    parseDiscards,
    parseTileRow,
    parseTiles,
} from "@/learn/tile-notation";

const CLOSING_QUESTIONS = 3;
const GROUPED_LINE = 8;
const GROUP_SIZE = 3;
const HAND_SIZE = 13;
const MOST_COLUMNS = 4;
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

interface DiscardLine {
    readonly isTapped: boolean;
    readonly row: DiscardRow;
}

interface Answer {
    readonly isRight: boolean;
    readonly name: string;
    readonly text: string;
}

interface Task {
    readonly answers: readonly Answer[];
    readonly discards: DiscardLine | null;
    readonly done: string;
    readonly heading: Line;
    readonly shown: readonly LabeledTiles[];
    readonly table: readonly TableColumn[];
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
        lines.filter(({ text }) => !/^[-#>`|]/.test(text)),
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
    const found = matches(lines, /^`(?<use>hand|tap) (?<notation>\d[^`]*)`(?: (?<label>.+))?$/);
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

function parseDiscardLine(heading: Line, lines: readonly Line[]): DiscardLine | null {
    const found = matches(lines, /^`(?<tap>tap )?discards (?<notation>[^`]+)` (?<label>.+)$/);
    if (found.length === 0) {
        return null;
    }
    const { label = "", notation = "", tap } = takeOne(found, heading, "line of discards");
    const row = parseDiscards(notation) ?? fail(heading, `cannot read the discards "${notation}"`);
    return { isTapped: tap !== undefined, row: { ...row, label: typeset(label) } };
}

function parseShownTiles(heading: Line, lines: readonly Line[]): readonly LabeledTiles[] {
    return matches(lines, /^`shown (?<notation>[^`]+)` (?<label>.+)$/).map(
        ({ label = "", notation = "" }) => ({
            faces: parseTiles(notation) ?? fail(heading, `cannot read the tiles "${notation}"`),
            label: typeset(label),
        }),
    );
}

function parseTable(heading: Line, lines: readonly Line[]): readonly TableColumn[] {
    const rows = lines
        .filter(({ text }) => text.startsWith("|"))
        .map(({ text }) =>
            text
                .split("|")
                .slice(1, -1)
                .map((cell) => cell.trim()),
        );
    const [headings = [], rule = [], values = [], ...more] = rows;
    const isWhole =
        headings.length <= MOST_COLUMNS &&
        [rule, values].every(({ length }) => length === headings.length) &&
        rule.every((cell) => /^-+$/.test(cell)) &&
        ![...headings, ...values].includes("") &&
        more.length === 0;
    return isWhole
        ? headings.map((text, column) => ({
              heading: typeset(text),
              value: typeset(values[column] ?? ""),
          }))
        : fail(
              heading,
              `a table has headings, "|---|" and one row, ${MOST_COLUMNS} columns at most`,
          );
}

function aids({ shown, table }: Task): Pick<ChooseStep, "shown" | "table"> {
    return { ...(shown.length > 0 && { shown }), ...(table.length > 0 && { table }) };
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

function checkHand(heading: Line, { called, tiles }: HeldTiles, size = HAND_SIZE): void {
    const count = tiles.length + called.length * GROUP_SIZE;
    if (count !== size) {
        fail(heading, `needs ${size} tiles, a called group counting as three, not ${count}`);
    }
}

function lastTileOf(heading: Line, { label, row: { drawn } }: TileLine): LastTile | null {
    if (drawn === null) {
        return null;
    }
    return label === ""
        ? fail(heading, "the last tile of `hand … + tile` needs a label after it")
        : { face: drawn, label };
}

function shownHand(heading: Line, tiles: TileLine): Partial<PickStep> {
    const lastTile = lastTileOf(heading, tiles);
    return {
        hand: tiles.row.tiles,
        handWrap: tiles.row.wrap,
        ...(lastTile !== null && { lastTile }),
    };
}

function facesToTap(
    { discards, heading }: Task,
    tapped: TileLine | null,
    groups: readonly (readonly TileFace[])[],
): readonly TileFace[] {
    if (discards?.isTapped === true) {
        return tapped === null ? discards.row.faces : fail(heading, "has two rows to tap");
    }
    if (tapped === null) {
        return groups.flat();
    }
    const { drawn, tiles } = tapped.row;
    return drawn === null ? tiles : [...tiles, drawn];
}

function parsePick(task: Task, groups: readonly (readonly TileFace[])[]): PickStep {
    const { answers, discards, done, heading, texts, tiles } = task;
    const tapped = tiles?.isTapped === true ? tiles : null;
    const isLastDrawn = tapped !== null && tapped.row.drawn !== null;
    if (tiles !== null && (tapped === null || isLastDrawn)) {
        checkHand(heading, tiles.row);
    } else if (tiles !== null && tiles.row.called.length > 0) {
        checkHand(heading, tiles.row, HAND_SIZE + 1);
    }
    const faces = facesToTap(task, tapped, groups);
    const items =
        claimTiles(faces, groups) ?? fail(heading, "the answers do not cover the tiles to tap");
    return {
        ...texts,
        ...aids(task),
        answers: rightItems(answers, items),
        called: tiles?.row.called ?? [],
        done,
        faces,
        kind: "pick",
        parts: wrongParts(answers, items),
        ...(discards !== null && { discards: discards.row }),
        ...(discards?.isTapped === true && { tapsDiscards: true }),
        ...(tapped?.row.wrap !== undefined && { facesWrap: tapped.row.wrap }),
        ...(tiles?.row.groupSizes !== undefined && { groupSizes: tiles.row.groupSizes }),
        ...(isLastDrawn && { isLastDrawn }),
        ...(tiles !== null && tapped === null && shownHand(heading, tiles)),
    };
}

function withoutTiles(
    heading: Line,
    { called, tiles, wrap = GROUPED_LINE }: HeldTiles,
    given: readonly TileFace[],
): HeldTiles {
    const free = [...tiles.keys()];
    for (const face of given) {
        const tile = free.findIndex((index) => tiles[index] === face);
        if (tile === -1) {
            fail(heading, `the hand has no ${face} for the call`);
        }
        free.splice(tile, 1);
    }
    return {
        called,
        tiles: tiles.filter((_face, index) => free.includes(index)),
        wrap: free.filter((index) => index < wrap).length,
    };
}

function parseOption(heading: Line, name: string, row: TileRow | undefined): ChooseOption {
    const [label = "", notation, ...more] = name.split(" | ");
    if (notation === undefined) {
        return { label };
    }
    const group = parseCalledGroup(notation);
    if (
        row === undefined ||
        group === null ||
        more.length > 0 ||
        group.faces[group.taken] !== row.drawn
    ) {
        return fail(heading, `cannot call "${notation}" on the last tile`);
    }
    const given = group.faces.filter((_face, index) => index !== group.taken);
    const left = withoutTiles(heading, row, given);
    return { label, leadsTo: { ...left, called: [group, ...row.called] } };
}

function handToChooseBy({ heading, tiles }: Task): Pick<ChooseStep, "hand" | "lastTile"> {
    if (tiles === null) {
        return {};
    }
    if (tiles.isTapped || (tiles.row.drawn === null && tiles.label !== "")) {
        return fail(heading, "needs `hand …`, or `hand … + tile` with a label after it");
    }
    checkHand(heading, tiles.row);
    const { called, groupSizes, tiles: hand, wrap } = tiles.row;
    const lastTile = lastTileOf(heading, tiles);
    return {
        hand: {
            called,
            tiles: hand,
            ...(groupSizes !== undefined && { groupSizes }),
            ...(wrap !== undefined && { wrap }),
        },
        ...(lastTile !== null && { lastTile }),
    };
}

function parseChoose(task: Task): ChooseStep {
    const { answers, discards, done, heading, texts, tiles } = task;
    if (discards?.isTapped === true) {
        return fail(heading, "has discards to tap, but its answers are words");
    }
    const items = answers.map((_answer, option) => [option]);
    return {
        ...texts,
        ...aids(task),
        ...handToChooseBy(task),
        answers: rightItems(answers, items),
        done,
        kind: "choose",
        options: answers.map(({ name }) => parseOption(heading, name, tiles?.row)),
        parts: wrongParts(answers, items),
        ...(discards !== null && { discards: discards.row }),
    };
}

function parseTask({ heading, lines }: Section, answers: readonly Answer[]): LessonStep {
    const right = answers.filter(({ isRight }) => isRight);
    const task: Task = {
        answers,
        discards: parseDiscardLine(heading, lines),
        done: takeOne(right, heading, "right answer").text,
        heading,
        shown: parseShownTiles(heading, lines),
        table: parseTable(heading, lines),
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
    if (tiles === null) {
        return fail(heading, "needs a line of tiles");
    }
    const { called, tiles: hand, wrap } = tiles.row;
    checkHand(heading, tiles.row, HAND_SIZE + 1);
    return {
        about: text,
        hand: { called, tiles: hand, ...(wrap !== undefined && { wrap }) },
        name: title,
    };
}

function checkLines(lines: readonly Line[]): void {
    const known =
        /^(?:### .|> .|`(?:hand|tap) \d[^`]*`(?: .|$)|`(?:tap )?discards [^`]+` .|`shown [^`]+` .|\|.+\|$|- \[[ x]\] .+?: .|- \d\S* .+?: .|[^-#>`|])/;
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
