import {
    LYING_Y_SHARE,
    TILE_EDGE_SHARE,
    WRAP_LAST_ROW_TILES,
} from "@/entities/table/lib/board-constants";
import { type BoardGeometry } from "@/entities/table/lib/board-geometry";
import { type BoardRect } from "@/entities/table/lib/board-geometry-frame";

export const RIVERS = [
    "river-bottom",
    "river-right",
    "river-right-wrap",
    "river-top",
    "river-left",
    "river-left-wrap",
] as const;

export function riverReserves({
    lengths,
}: BoardGeometry): Record<(typeof RIVERS)[number], BoardRect> {
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const [cx, cy, hx, h, gap, rh, drop] = [
        "cx",
        "cy",
        "hx",
        "h",
        "g",
        "rh",
        "latest-drop-gap",
    ].map(length);
    const edge = TILE_EDGE_SHARE * length("rw");
    const down = rh * LYING_Y_SHARE;
    const sideRow = 5 * length("rw") * LYING_Y_SHARE + down + drop;
    const wrapRow = (WRAP_LAST_ROW_TILES - 1) * length("rw") * LYING_Y_SHARE + down + drop;
    return {
        "river-bottom": {
            bottom: cy + h + gap + 3 * down + drop + edge,
            left: cx - hx,
            right: length("reach-bottom-right"),
            top: cy + h + gap,
        },
        "river-left": {
            bottom: cy - h + sideRow + edge,
            left: length("reach-left") + rh,
            right: cx - hx - gap,
            top: cy - h,
        },
        "river-left-wrap": {
            bottom: cy - h + wrapRow + edge,
            left: length("reach-left"),
            right: length("reach-left") + rh,
            top: cy - h,
        },
        "river-right": {
            bottom: cy + h - length("river-right-lift") + edge,
            left: cx + hx + gap,
            right: length("reach-right") - rh,
            top: cy + h - length("river-right-lift") - sideRow,
        },
        "river-right-wrap": {
            bottom: cy + h - length("river-right-lift") + edge,
            left: length("reach-right") - rh,
            right: length("reach-right"),
            top: cy + h - length("river-right-lift") - wrapRow,
        },
        "river-top": {
            bottom: cy - h - length("g-top") + edge,
            left: length("reach-top-left"),
            right: cx + hx,
            top: length("reach-top-row3") - down - drop,
        },
    };
}

export function leaveSquare({ lengths }: BoardGeometry): BoardRect {
    const [left = Number.NaN, top = Number.NaN, side = Number.NaN] = [
        "leave-left",
        "leave-top",
        "menu-size",
    ].map((name) => lengths[name]);
    return { bottom: top + side, left, right: left + side, top };
}

export function cogSquare({ areas, lengths }: BoardGeometry): BoardRect | undefined {
    const slot = areas["corner"];
    if (slot === undefined) {
        return undefined;
    }
    const side = lengths["menu-size"] ?? Number.NaN;
    const top = slot.top - (lengths["menu-rise"] ?? 0);
    return {
        bottom: top + side,
        left: slot.right - side,
        right: slot.right,
        top,
    };
}

export function fullscreenSquare({ lengths }: BoardGeometry): BoardRect | undefined {
    const { "fullscreen-left": left, "fullscreen-top": top, "menu-size": side } = lengths;
    return left === undefined || top === undefined || side === undefined
        ? undefined
        : { bottom: top + side, left, right: left + side, top };
}
