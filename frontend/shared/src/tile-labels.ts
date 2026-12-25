import { type TileFace } from "./tile-faces";
import { WIND_LETTERS, type WindScript, pageWindScript } from "./winds";

export const TILE_LABELS_KEY = "ronin.v2.tile-labels";

export function pageTileLabels(): WindScript | null {
    return document.documentElement.dataset.tileLabels === "on" ? pageWindScript() : null;
}

function showTileLabels(on: boolean): void {
    if (on) {
        document.documentElement.dataset.tileLabels = "on";
        return;
    }
    delete document.documentElement.dataset.tileLabels;
}

export function applyTileLabels(on: boolean): void {
    showTileLabels(on);
    try {
        localStorage.setItem(TILE_LABELS_KEY, JSON.stringify(on));
    } catch {
        return;
    }
}

export function restoreTileLabels(): void {
    try {
        showTileLabels(JSON.parse(localStorage.getItem(TILE_LABELS_KEY) ?? "false") === true);
    } catch {
        showTileLabels(false);
    }
}

/**
 * The honors' labels in rank order, the winds then white, green and red: the dragons take two letters where one would
 * read as West. None in kanji, which the honors' faces already are.
 */
const HONOR_LABELS: Readonly<Record<WindScript, readonly string[]>> = {
    cyrillic: [...WIND_LETTERS.cyrillic, "Б", "Зе", "К"],
    kanji: [],
    latin: [...WIND_LETTERS.latin, "Wh", "G", "R"],
};

/** A face's corner label: a suit tile's rank, an honor's letters in `script`. */
export function tileLabel(face: TileFace, script: WindScript): string | null {
    const rank = face.charAt(0);
    if (!face.endsWith("z")) {
        return rank === "0" ? "5" : rank;
    }
    return HONOR_LABELS[script][Number(rank) - 1] ?? null;
}
