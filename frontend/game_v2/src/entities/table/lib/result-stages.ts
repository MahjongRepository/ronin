/** The staged reveal's pace, in ms from the moment a held result's panel shows. */
export const RESULT_STAGE_MS = {
    countAfterValue: 300,
    hanFuAfterRows: 150,
    ranks: 600,
    ranksAfterCount: 120,
    rowStep: 150,
    rowsSpan: 600,
    valueAfterHanFu: 150,
} as const;

export const COUNT_TICKS = 15;
const FIRST_TICK_MS = 24;
const TICK_SLOWS_BY_MS = 4;

const COUNT_TICK_ENDS_MS = Array.from(
    { length: COUNT_TICKS },
    (_tick, index) => (index + 1) * (FIRST_TICK_MS + (index * TICK_SLOWS_BY_MS) / 2),
);
const COUNT_MS = COUNT_TICK_ENDS_MS.at(-1) ?? 0;

export function countTickAt(elapsedMs: number): number {
    return COUNT_TICK_ENDS_MS.filter((end) => end <= elapsedMs).length;
}

/**
 * When each part of a held result shows, in ms from the panel showing: the scoring rows one by one (a long list
 * closer together, so every list's rows land within `rowsSpan`), the han and fu, the value stamped, the seats' changes
 * counted into their totals over `countMs`, then the placements.
 */
export interface ResultStages {
    readonly rows: readonly number[];
    readonly hanFu: number;
    readonly value: number;
    readonly count: number;
    readonly countMs: number;
    readonly ranks: number;
    readonly ranksMs: number;
    readonly end: number;
}

export function resultStages(rowCount: number): ResultStages {
    const step =
        rowCount > 1
            ? Math.min(RESULT_STAGE_MS.rowStep, RESULT_STAGE_MS.rowsSpan / (rowCount - 1))
            : 0;
    const rows = Array.from({ length: rowCount }, (_row, index) => Math.round(index * step));
    const hanFu = rowCount === 0 ? 0 : (rows.at(-1) ?? 0) + RESULT_STAGE_MS.hanFuAfterRows;
    const value = hanFu + RESULT_STAGE_MS.valueAfterHanFu;
    const count = value + RESULT_STAGE_MS.countAfterValue;
    const ranks = count + COUNT_MS + RESULT_STAGE_MS.ranksAfterCount;
    return {
        count,
        countMs: COUNT_MS,
        end: ranks + RESULT_STAGE_MS.ranks,
        hanFu,
        ranks,
        ranksMs: RESULT_STAGE_MS.ranks,
        rows,
        value,
    };
}
