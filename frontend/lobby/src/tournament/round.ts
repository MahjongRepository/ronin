import { type BotLevel } from "@/game-modes";
import { type PlayerResult } from "@/tournament/results";

const SEATS_PER_TABLE = 4;
const MAX_TABLES = 40;

export const SEATINGS = ["random", "swiss", "manual"] as const;

export type Seating = (typeof SEATINGS)[number];

/** The bots the owner may put on empty seats; the lobby takes no other level for a tournament. */
export const ROUND_BOTS = [null, "easy", "medium"] as const satisfies readonly (BotLevel | null)[];

export type RoundBots = (typeof ROUND_BOTS)[number];

/** A seat for a bot in a table's players, as the lobby's API writes it. */
export const BOT_SEAT = "";

const BOT_SEAT_POSITION = 0;

export interface LadderRow {
    readonly finalScore: number | null;
    readonly name: string;
    readonly position: number;
}

export interface UnstartedTable {
    readonly code: string;
    readonly index: number;
    readonly players: readonly string[];
}

export type RoundFailure =
    | { readonly kind: "refused"; readonly code: string; readonly players: readonly string[] }
    | { readonly kind: "unstarted"; readonly tables: readonly UnstartedTable[] };

/** The owner's choices for the next games; `ladder` keeps its numbers while the dialog is open, so typed ones never change their player. */
export interface RoundDraft {
    readonly bots: RoundBots;
    readonly failure: RoundFailure | null;
    readonly ladder: readonly LadderRow[] | null;
    readonly ladderFailed: boolean;
    readonly picks: ReadonlyMap<string, boolean>;
    readonly positions: string;
    readonly seating: Seating;
    readonly starting: RoundPlan | null;
}

export type RoundProblem =
    | { readonly kind: "format"; readonly line: number }
    | { readonly kind: "incomplete"; readonly count: number }
    | { readonly kind: "no_player"; readonly line: number }
    | { readonly kind: "offline"; readonly players: readonly string[] }
    | { readonly kind: "repeated"; readonly player: string }
    | { readonly kind: "too_many"; readonly count: number }
    | { readonly kind: "unknown"; readonly position: number };

export interface RoundPlan {
    readonly botCount: number;
    readonly players: readonly string[];
    readonly problem: RoundProblem | null;
    readonly replaced: readonly string[];
    readonly tableCount: number;
}

export const NO_ROUND: RoundDraft = {
    bots: null,
    failure: null,
    ladder: null,
    ladderFailed: false,
    picks: new Map(),
    positions: "",
    seating: "random",
    starting: null,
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
    const ranked = results
        .filter(({ isBot }) => !isBot)
        .map(({ finalScore, name }, index) => ({ finalScore, name, position: index + 1 }));
    return withNewcomers(ranked, online);
}

export function isPicked(draft: RoundDraft, row: LadderRow): boolean {
    return draft.picks.get(row.name) ?? true;
}

function planPicked(
    draft: RoundDraft,
    ladder: readonly LadderRow[],
    online: ReadonlySet<string>,
): RoundPlan {
    const players = ladder
        .filter((row) => online.has(row.name) && isPicked(draft, row))
        .map((row) => row.name);
    const tableCount = Math.ceil(players.length / SEATS_PER_TABLE);
    const emptySeats = tableCount * SEATS_PER_TABLE - players.length;
    const isComplete = players.length > 0 && (emptySeats === 0 || draft.bots !== null);
    return {
        botCount: emptySeats,
        players,
        problem: isComplete ? null : { count: players.length, kind: "incomplete" },
        replaced: [],
        tableCount,
    };
}

const FULL_TABLE_LINE = /^\d+(?:[\s,-]+\d+){3}$/u;
const TABLE_LINE = /^\d+(?:[\s,-]+\d+){0,3}$/u;

function findRepeated(players: readonly string[]): RoundProblem | null {
    const repeated = players.find((name, index) => players.indexOf(name) !== index);
    return repeated === undefined ? null : { kind: "repeated", player: repeated };
}

function findOffline(players: readonly string[], online: ReadonlySet<string>): RoundProblem | null {
    const offline = players.filter((name) => !online.has(name));
    return offline.length === 0 ? null : { kind: "offline", players: offline };
}

function seatBots(
    table: readonly string[],
    online: ReadonlySet<string>,
    bots: RoundBots,
): readonly string[] {
    return bots === null
        ? table
        : Array.from({ length: SEATS_PER_TABLE }, (_seat, wind) => {
              const name = table[wind];
              return name !== undefined && online.has(name) ? name : BOT_SEAT;
          });
}

interface TypedTable {
    readonly names: readonly string[];
    readonly problem: RoundProblem | null;
    readonly replaced: readonly string[];
    readonly seats: readonly string[];
}

function readTable(
    table: string,
    line: number,
    {
        bots,
        ladder,
        online,
    }: Pick<RoundDraft, "bots"> & {
        readonly ladder: readonly LadderRow[];
        readonly online: ReadonlySet<string>;
    },
): TypedTable {
    const tableLine = bots === null ? FULL_TABLE_LINE : TABLE_LINE;
    if (!tableLine.test(table)) {
        return { names: [], problem: { kind: "format", line }, replaced: [], seats: [] };
    }
    const positions = table.split(/[\s,-]+/u).map(Number);
    const unknown = positions.find(
        (position) =>
            ladder[position - 1] === undefined && (bots === null || position !== BOT_SEAT_POSITION),
    );
    if (unknown !== undefined) {
        return {
            names: [],
            problem: { kind: "unknown", position: unknown },
            replaced: [],
            seats: [],
        };
    }
    const names = positions.map((position) => ladder[position - 1]?.name ?? BOT_SEAT);
    const seats = seatBots(names, online, bots);
    const hasPlayer = seats.some((name) => name !== BOT_SEAT);
    return {
        names: names.filter((name) => name !== BOT_SEAT),
        problem: hasPlayer ? null : { kind: "no_player", line },
        replaced: seats.map((seat, wind) =>
            seat === BOT_SEAT ? (names[wind] ?? BOT_SEAT) : BOT_SEAT,
        ),
        seats,
    };
}

function planPositions(
    { bots, positions }: RoundDraft,
    ladder: readonly LadderRow[],
    online: ReadonlySet<string>,
): RoundPlan {
    const tables = positions
        .split("\n")
        .map((text, index) => ({ line: index + 1, table: text.trim() }))
        .filter(({ table }) => table !== "")
        .map(({ line, table }) => readTable(table, line, { bots, ladder, online }));
    const names = tables.flatMap((table) => table.names);
    const seats = tables.flatMap((table) => table.seats);
    const lineProblem = tables.find(({ problem }) => problem !== null)?.problem;
    return {
        botCount: seats.filter((name) => name === BOT_SEAT).length,
        players: seats,
        problem:
            lineProblem ??
            findRepeated(names) ??
            (bots === null ? findOffline(names, online) : null),
        replaced: tables.flatMap((table) => table.replaced),
        tableCount: seats.length / SEATS_PER_TABLE,
    };
}

export function planRound(draft: RoundDraft, online: readonly string[]): RoundPlan {
    const ladder = draft.ladder ?? [];
    const onlineNames = new Set(online);
    const plan =
        draft.seating === "manual"
            ? planPositions(draft, ladder, onlineNames)
            : planPicked(draft, ladder, onlineNames);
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

export function keepTables(positions: string, tables: readonly UnstartedTable[]): string {
    const lines = positions.split("\n").filter((line) => line.trim() !== "");
    return tables.map(({ index }) => lines[index] ?? "").join("\n");
}
