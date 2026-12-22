/** The staged reveal's pace, in ms from the moment a held result's panel shows. */
export const RESULT_STAGE_MS = {
    count: 700,
    countAfterValue: 300,
    hanFuAfterRows: 150,
    ranks: 600,
    ranksAfterCount: 150,
    rowStep: 150,
    rowsSpan: 600,
    valueAfterHanFu: 150,
} as const;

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
    const ranks = count + RESULT_STAGE_MS.count + RESULT_STAGE_MS.ranksAfterCount;
    return {
        count,
        countMs: RESULT_STAGE_MS.count,
        end: ranks + RESULT_STAGE_MS.ranks,
        hanFu,
        ranks,
        ranksMs: RESULT_STAGE_MS.ranks,
        rows,
        value,
    };
}
