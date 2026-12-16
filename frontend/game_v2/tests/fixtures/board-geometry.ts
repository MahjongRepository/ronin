import { PAGE_GUTTER } from "@/entities/table/lib/board-constants";
import {
    type BoardGeometry,
    type BoardTracks,
    boardGeometry,
} from "@/entities/table/lib/board-geometry";
import {
    type BoardBox,
    type BoardEdges,
    type BoardInput,
    type BoardRect,
    type BoardSlots,
} from "@/entities/table/lib/board-geometry-frame";

export const NO_INSETS: BoardEdges = { bottom: 0, left: 0, right: 0, top: 0 };
export const LIVE_SLOTS: BoardSlots = { band: "play" };
export const SEATED_SLOTS: BoardSlots = { band: "play", stickers: true };
export const REPLAY_SLOTS: BoardSlots = { band: "replay" };

/**
 * A window's board under the padding its page holds: with a gutter applied each edge pads the larger of its safe inset
 * and the gutter, without one (a phone's board) the side and top insets alone and the bottom nothing.
 */
export function windowGeometry(
    window: BoardBox,
    applied = 0,
    insets: BoardEdges = NO_INSETS,
): BoardGeometry {
    return boardGeometry(windowInput(window, applied, insets));
}

export function windowInput(
    { height, width }: BoardBox,
    applied: number,
    insets: BoardEdges,
): BoardInput {
    function pad(inset: number): number {
        return Math.max(inset, applied);
    }
    const appliedEdges: BoardEdges = {
        bottom: applied === 0 ? 0 : pad(insets.bottom),
        left: pad(insets.left),
        right: pad(insets.right),
        top: pad(insets.top),
    };
    const box = {
        height: height - appliedEdges.top - appliedEdges.bottom,
        width: width - appliedEdges.left - appliedEdges.right,
    };
    return { appliedEdges, box, safeInsets: insets, slots: LIVE_SLOTS };
}

/** Each named line of a grid template at its offset from the grid's start (px). */
function trackLines(template: string): Map<string, number> {
    const lines = new Map<string, number>();
    let offset = 0;
    for (const { groups } of template.matchAll(/\[(?<names>[^\]]*)\]|(?<size>[\d.e+-]+)px/gu)) {
        for (const name of groups?.names?.split(" ") ?? []) {
            lines.set(name, offset);
        }
        offset += Number(groups?.size ?? 0);
    }
    return lines;
}

/** Each length to a tenth of a pixel, as `slotAreas` rounds an area's lines. */
export function tenths(edges: readonly number[]): number[] {
    return edges.map((edge) => Math.round(edge * 10) / 10);
}

/** Each slot's area on the shell's tracks: its start and end lines across, then down, to a tenth of a pixel. */
export function slotAreas({ columns, rows }: BoardTracks): Record<string, number[]> {
    const across = trackLines(columns);
    const down = trackLines(rows);
    const slots = [...across.keys()]
        .filter((name) => name.endsWith("-start"))
        .map((name) => name.slice(0, -6));
    return Object.fromEntries(
        slots.map((slot) => [
            slot,
            [
                across.get(`${slot}-start`),
                down.get(`${slot}-start`),
                across.get(`${slot}-end`),
                down.get(`${slot}-end`),
            ].map((line) => Math.round((line ?? Number.NaN) * 10) / 10),
        ]),
    );
}

/** The replay's board in a live board's box. */
export function replayOf({ box }: BoardGeometry, gutter = PAGE_GUTTER): BoardGeometry {
    return boardGeometry({
        appliedEdges: { bottom: gutter, left: gutter, right: gutter, top: gutter },
        box,
        safeInsets: NO_INSETS,
        slots: REPLAY_SLOTS,
    });
}

/** Whether a phone's band holds its widest prompt, four call kinds and Pass, in rows of 40px buttons or taller. */
export function holdsWidestPhonePrompt(input: BoardInput): boolean {
    const { areas, lengths } = boardGeometry({
        ...input,
        slots: { band: "play", decisionCapacity: 5 },
    });
    const band = areas["actions"] ?? UNPLACED;
    const [width, height, gap, rowGap] = ["call-w", "call-h", "call-gap", "call-row-gap"].map(
        (name) => lengths[name] ?? Number.NaN,
    );
    const perRow = Math.floor((band.right - band.left + gap + 0.01) / (width + gap));
    const rows = Math.ceil(5 / perRow);
    return height >= 40 && rows * height + (rows - 1) * rowGap <= band.bottom - band.top + 0.01;
}

export type PlateSeat = "bottom" | "right" | "top" | "left";

export function lengthOf({ lengths }: BoardGeometry, name: string): number {
    return lengths[name] ?? Number.NaN;
}

/** A seat's plate as the screen shows it: its box turned with its seat from the anchor where its hand starts. */
export function shownPlate(board: BoardGeometry, seat: PlateSeat): BoardRect {
    const left = lengthOf(board, `plate-${seat}-x`);
    const top = lengthOf(board, `plate-${seat}-y`);
    const width = lengthOf(board, `plate-${seat}-w`);
    const height = lengthOf(board, "badge-h");
    if (seat === "bottom") {
        return { bottom: top + height, left, right: left + width, top };
    }
    const along = lengthOf(board, `plate-${seat}-along`);
    const rise = lengthOf(board, `plate-${seat}-rise`);
    return {
        left: {
            bottom: top + along + width,
            left: left + rise - height,
            right: left + rise,
            top: top + along,
        },
        right: {
            bottom: top - along,
            left: left - rise,
            right: left - rise + height,
            top: top - along - width,
        },
        top: {
            bottom: top + rise,
            left: left - along - width,
            right: left - along,
            top: top + rise - height,
        },
    }[seat];
}

export const UNPLACED: BoardRect = {
    bottom: Number.NaN,
    left: Number.NaN,
    right: Number.NaN,
    top: Number.NaN,
};

export function stickersSquare({ lengths }: BoardGeometry): BoardRect | undefined {
    const side = lengths["menu-size"] ?? Number.NaN;
    const { "stickers-left": left, "stickers-top": top } = lengths;
    return left === undefined || top === undefined
        ? undefined
        : { bottom: top + side, left, right: left + side, top };
}

function withoutStickers({ lengths }: BoardGeometry): Readonly<Record<string, number>> {
    return Object.fromEntries(
        Object.entries(lengths).filter(([name]) => !name.startsWith("stickers-")),
    );
}

export function overlaps(first: BoardRect, second: BoardRect): boolean {
    return (
        first.left < second.right &&
        second.left < first.right &&
        first.top < second.bottom &&
        second.top < first.bottom
    );
}

export function displacesNothing(
    seated: BoardGeometry,
    spectator: BoardGeometry | undefined,
): boolean {
    return (
        JSON.stringify([seated.areas, withoutStickers(seated), seated.strips]) ===
        JSON.stringify([spectator?.areas, spectator?.lengths, spectator?.strips])
    );
}
