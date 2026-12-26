export interface ColumnSort<Column extends string> {
    readonly column: Column;
    readonly descending: boolean;
}

export function nextColumnSort<Column extends string>(
    current: ColumnSort<Column>,
    column: Column,
    lowFirst: ReadonlySet<Column>,
): ColumnSort<Column> {
    return current.column === column
        ? { column, descending: !current.descending }
        : { column, descending: !lowFirst.has(column) };
}
