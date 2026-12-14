import { localStore } from "@ronin/shared/local-store";

export const TABLE_PATTERNS = ["seats", "plain", "flowers"] as const;
export type TablePattern = (typeof TABLE_PATTERNS)[number];

export const DEFAULT_TABLE_PATTERN: TablePattern = "seats";
const PATTERN_ATTRIBUTE = "data-table-pattern";

function isTablePattern(value: unknown): value is TablePattern {
    return TABLE_PATTERNS.some((pattern) => pattern === value);
}

const store = localStore<TablePattern>(
    "ronin.v2.table-pattern",
    (stored) => (isTablePattern(stored) ? stored : DEFAULT_TABLE_PATTERN),
    DEFAULT_TABLE_PATTERN,
);

export function pageTablePattern(): TablePattern {
    const shown = document.documentElement.getAttribute(PATTERN_ATTRIBUTE);
    return isTablePattern(shown) ? shown : DEFAULT_TABLE_PATTERN;
}

function showTablePattern(pattern: TablePattern): void {
    document.documentElement.setAttribute(PATTERN_ATTRIBUTE, pattern);
}

export function applyTablePattern(pattern: TablePattern): void {
    showTablePattern(pattern);
    store.save(pattern);
}

export function restoreTablePattern(): void {
    showTablePattern(store.load());
}
