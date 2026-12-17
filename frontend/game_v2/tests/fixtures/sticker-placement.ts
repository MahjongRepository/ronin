type Length = (name: string) => number;

type Seat = "bottom" | "right" | "top" | "left";

interface Box {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

const SEATS: readonly Seat[] = ["bottom", "right", "top", "left"];

/** Where a nameplate's x and y axes point on the screen once its stylesheet turns it with its seat. */
const PLATE_TURNS: Readonly<Record<Seat, readonly [[number, number], [number, number]]>> = {
    bottom: [
        [1, 0],
        [0, 1],
    ],
    left: [
        [0, 1],
        [-1, 0],
    ],
    right: [
        [0, -1],
        [1, 0],
    ],
    top: [
        [-1, 0],
        [0, -1],
    ],
};

/** A seat's pill as the nameplate's stylesheet draws it: turned from its corner, then moved along and lifted. */
function pillBox(length: Length, seat: Seat): Box {
    const [[ax, ay], [bx, by]] = PLATE_TURNS[seat];
    const along = length(`plate-${seat}-along`);
    const pillTop = (length("badge-h") - length("plate-pill-h")) / 2 - length(`plate-${seat}-rise`);
    const corners = [
        [along, pillTop],
        [along + length(`plate-${seat}-w`), pillTop + length("plate-pill-h")],
    ].map(([alongBy = 0, downBy = 0]) => [
        length(`plate-${seat}-x`) + alongBy * ax + downBy * bx,
        length(`plate-${seat}-y`) + alongBy * ay + downBy * by,
    ]);
    const lefts = corners.map(([left = 0]) => left);
    const tops = corners.map(([, top = 0]) => top);
    return {
        bottom: Math.max(...tops),
        left: Math.min(...lefts),
        right: Math.max(...lefts),
        top: Math.min(...tops),
    };
}

function covers(one: Box, other: Box): boolean {
    return (
        one.left < other.right &&
        other.left < one.right &&
        one.top < other.bottom &&
        other.top < one.bottom
    );
}

function centreDistance(box: Box, left: number, top: number): number {
    return Math.hypot((box.left + box.right) / 2 - left, (box.top + box.bottom) / 2 - top);
}

/**
 * Where each seat's sticker card stands from the lengths a board writes: whether it covers no seat's pill, and whether it
 * stands on its own plate's field side, its centre nearer the table's centre than its pill's.
 */
export function stickerCardPlacement(
    length: Length,
): Readonly<Record<string, { readonly clearOfPills: boolean; readonly fieldSide: boolean }>> {
    const pills = SEATS.map((seat) => pillBox(length, seat));
    const half = length("sticker-side") / 2;
    const cx = length("cx");
    const cy = length("cy");
    const placements = SEATS.map((seat) => {
        const left = length(`sticker-${seat}-x`);
        const top = length(`sticker-${seat}-y`);
        const card = { bottom: top + half, left: left - half, right: left + half, top: top - half };
        const pill = pillBox(length, seat);
        return [
            seat,
            {
                clearOfPills: pills.every((other) => !covers(card, other)),
                fieldSide: centreDistance(card, cx, cy) < centreDistance(pill, cx, cy),
            },
        ] as const;
    });
    return Object.fromEntries(placements);
}

/** Every seat's card placed as it should be: clear of every pill and on its plate's field side. */
export const EVERY_CARD_PLACED = Object.fromEntries(
    SEATS.map((seat) => [seat, { clearOfPills: true, fieldSide: true }]),
);
