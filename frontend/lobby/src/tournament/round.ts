import { type PlayerResult } from "@/tournament/results";

const SEATS_PER_TABLE = 4;
const MAX_TABLES = 40;

export const SEATINGS = ["random", "swiss", "manual"] as const;

export type Seating = (typeof SEATINGS)[number];

export interface LadderRow {
    readonly finalScore: number | null;
    readonly name: string;
    readonly position: number;
}

export interface UnstartedTable {
    readonly code: string;
    readonly players: readonly string[];
}

export type RoundFailure =
    | { readonly kind: "refused"; readonly code: string; readonly players: readonly string[] }
    | { readonly kind: "unstarted"; readonly tables: readonly UnstartedTable[] };

/** The owner's choices for the next games; `ladder` keeps its numbers while the dialog is open, so typed ones never change their player. */
export interface RoundDraft {
    readonly failure: RoundFailure | null;
    readonly ladder: readonly LadderRow[] | null;
    readonly ladderFailed: boolean;
    readonly picks: ReadonlyMap<string, boolean>;
    readonly positions: string;
    readonly seating: Seating;
    readonly starting: boolean;
}

export type RoundProblem =
    | { readonly kind: "format"; readonly line: number }
    | { readonly kind: "incomplete"; readonly count: number }
    | { readonly kind: "offline"; readonly players: readonly string[] }
    | { readonly kind: "repeated"; readonly player: string }
    | { readonly kind: "too_many"; readonly count: number }
    | { readonly kind: "unknown"; readonly position: number };

export interface RoundPlan {
    readonly players: readonly string[];
    readonly problem: RoundProblem | null;
    readonly tableCount: number;
}

export const NO_ROUND: RoundDraft = {
    failure: null,
    ladder: null,
    ladderFailed: false,
    picks: new Map(),
    positions: "",
    seating: "random",
    starting: false,
};

export function withNewcomers(
    ladder: readonly LadderRow[],
    online: readonly string[],
): readonly LadderRow[] {
    const listed = new Set(ladder.map((row) => row.name));
    const newcomers = online.filter((name) => !listed.has(name));
    return [
        ...ladder,
        ...newcomers.map((name, index) => ({
            finalScore: null,
            name,
            position: ladder.length + index + 1,
        })),
    ];
}

export function buildLadder(
    results: readonly PlayerResult[],
    online: readonly string[],
): readonly LadderRow[] {
    const ranked = results.map(({ finalScore, name }, index) => ({
        finalScore,
        name,
        position: index + 1,
    }));
    return withNewcomers(ranked, online);
}

function organizesOnly(row: LadderRow, owner: string): boolean {
    return row.name === owner && row.finalScore === null;
}

export function isPicked(draft: RoundDraft, row: LadderRow, owner: string): boolean {
    return draft.picks.get(row.name) ?? !organizesOnly(row, owner);
}

function planPicked(
    draft: RoundDraft,
    ladder: readonly LadderRow[],
    online: ReadonlySet<string>,
    owner: string,
): RoundPlan {
    const players = ladder
        .filter((row) => online.has(row.name) && isPicked(draft, row, owner))
        .map((row) => row.name);
    const isComplete = players.length > 0 && players.length % SEATS_PER_TABLE === 0;
    return {
        players,
        problem: isComplete ? null : { count: players.length, kind: "incomplete" },
        tableCount: Math.floor(players.length / SEATS_PER_TABLE),
    };
}

const TABLE_LINE = /^\d+(?:[\s,-]+\d+){3}$/u;

function findSeatingProblem(
    players: readonly string[],
    online: ReadonlySet<string>,
): RoundProblem | null {
    const repeated = players.find((name, index) => players.indexOf(name) !== index);
    if (repeated !== undefined) {
        return { kind: "repeated", player: repeated };
    }
    const offline = players.filter((name) => !online.has(name));
    return offline.length === 0 ? null : { kind: "offline", players: offline };
}

function planPositions(
    text: string,
    ladder: readonly LadderRow[],
    online: ReadonlySet<string>,
): RoundPlan {
    const players: string[] = [];
    let problem: RoundProblem | null = null;
    for (const [index, line] of text.split("\n").entries()) {
        const table = line.trim();
        if (table !== "" && !TABLE_LINE.test(table)) {
            problem ??= { kind: "format", line: index + 1 };
        } else if (table !== "") {
            const positions = table.split(/[\s,-]+/u).map(Number);
            const unknown = positions.find((position) => ladder[position - 1] === undefined);
            if (unknown === undefined) {
                players.push(...positions.map((position) => ladder[position - 1]?.name ?? ""));
            } else {
                problem ??= { kind: "unknown", position: unknown };
            }
        }
    }
    return {
        players,
        problem: problem ?? findSeatingProblem(players, online),
        tableCount: players.length / SEATS_PER_TABLE,
    };
}

export function planRound(draft: RoundDraft, online: readonly string[], owner: string): RoundPlan {
    const ladder = draft.ladder ?? [];
    const onlineNames = new Set(online);
    const plan =
        draft.seating === "manual"
            ? planPositions(draft.positions, ladder, onlineNames)
            : planPicked(draft, ladder, onlineNames, owner);
    return plan.problem === null && plan.tableCount > MAX_TABLES
        ? { ...plan, problem: { count: MAX_TABLES, kind: "too_many" } }
        : plan;
}

export function tablesOf(players: readonly string[]): readonly (readonly string[])[] {
    return Array.from({ length: Math.ceil(players.length / SEATS_PER_TABLE) }, (_table, index) =>
        players.slice(index * SEATS_PER_TABLE, (index + 1) * SEATS_PER_TABLE),
    );
}

export function hasTypedPositions({ positions }: RoundDraft): boolean {
    return positions.trim() !== "";
}

export function positionsOf(
    ladder: readonly LadderRow[],
    tables: readonly UnstartedTable[],
): string {
    const positions = new Map(ladder.map(({ name, position }) => [name, position]));
    return tables
        .map(({ players }) => players.map((name) => positions.get(name) ?? "").join("-"))
        .join("\n");
}
