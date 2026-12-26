import { type TemplateResult, html, nothing } from "lit-html";

import { type ColumnSort } from "@/column-sort";
import { type MessageKey, t } from "@/i18n";

export interface SortHeader<Column extends string> {
    readonly column: Column;
    readonly label: MessageKey;
    readonly title?: MessageKey;
}

export interface TableSort<Column extends string> {
    readonly main: ColumnSort<Column>;
    readonly onSort: (column: Column) => void;
    readonly tieBreak?: ColumnSort<Column> | undefined;
}

function directionIn<Column extends string>(
    sort: ColumnSort<Column> | undefined,
    column: Column,
): "ascending" | "descending" | typeof nothing {
    if (sort?.column !== column) {
        return nothing;
    }
    return sort.descending ? "descending" : "ascending";
}

export function sortHeader<Column extends string>(
    { column, label, title }: SortHeader<Column>,
    { main, onSort, tieBreak }: TableSort<Column>,
): TemplateResult {
    return html`<th scope="col" aria-sort=${directionIn(main, column)} data-tie-break=${directionIn(tieBreak, column)}>
        <button
            type="button"
            class="ranking-sort"
            title=${title === undefined ? nothing : t(title)}
            @click=${() => {
                onSort(column);
            }}
        >
            ${t(label)}
        </button>
    </th>`;
}
