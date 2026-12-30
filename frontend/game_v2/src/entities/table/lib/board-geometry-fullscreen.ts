import { type BoardGeometry } from "./board-geometry";
import { type BoardRect } from "./board-geometry-frame";

const BUTTON_GAP = 4;

const TILE_AREAS = ["hand", "strip-", "norths-"] as const;

function overlap(first: BoardRect, second: BoardRect): boolean {
    return (
        first.left < second.right &&
        second.left < first.right &&
        first.top < second.bottom &&
        second.top < first.bottom
    );
}

function squareAt(left: number, top: number, side: number): BoardRect {
    return { bottom: top + side, left, right: left + side, top };
}

function rightLineReach({ areas, strips }: BoardGeometry): BoardRect[] {
    const strip = areas["strip-right"];
    return strip === undefined || strips === null
        ? []
        : [{ ...strip, top: Math.min(strip.top, strip.bottom - strips.right.line) }];
}

function takenPlaces(board: BoardGeometry, side: number): BoardRect[] {
    const { areas, lengths } = board;
    const strips = Object.entries(areas).flatMap(([name, area]) =>
        area !== undefined && TILE_AREAS.some((start) => name.startsWith(start)) ? [area] : [],
    );
    const tiles = [...strips, ...rightLineReach(board)];
    const { "stickers-left": left, "stickers-top": top } = lengths;
    return left === undefined || top === undefined ? tiles : [...tiles, squareAt(left, top, side)];
}

export function placeFullscreen(board: BoardGeometry): BoardGeometry {
    const { areas, lengths } = board;
    const {
        "leave-left": leaveLeft,
        "leave-top": leaveTop,
        "menu-rise": rise = 0,
        "menu-size": side,
    } = lengths;
    const { corner } = areas;
    if (
        corner === undefined ||
        leaveLeft === undefined ||
        leaveTop === undefined ||
        side === undefined
    ) {
        return board;
    }
    const cog = squareAt(corner.right - side, corner.top - rise, side);
    const leaveUnderCog = Math.abs(leaveLeft - cog.left) < 1 && leaveTop > cog.top;
    const foot = leaveUnderCog ? leaveTop + side : cog.bottom;
    const taken = takenPlaces(board, side);
    const place = [
        squareAt(cog.left, foot + BUTTON_GAP, side),
        squareAt(leaveLeft - BUTTON_GAP - side, leaveTop, side),
    ].find((square) => !taken.some((other) => overlap(square, other)));
    return place === undefined
        ? board
        : {
              ...board,
              lengths: { ...lengths, "fullscreen-left": place.left, "fullscreen-top": place.top },
          };
}
