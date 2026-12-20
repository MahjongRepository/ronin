import { type GameMode } from "./types";

const TABLE_SIDES = 4;

export interface Seating {
    readonly firstDealerSeat: number;
    readonly mode: Pick<GameMode, "seatCount">;
}

function chairOf({ firstDealerSeat, mode: { seatCount } }: Seating, seat: number): number {
    return (seat - firstDealerSeat + seatCount) % seatCount;
}

export function sidesApart(seating: Seating, fromSeat: number, toSeat: number): number {
    return (chairOf(seating, toSeat) - chairOf(seating, fromSeat) + TABLE_SIDES) % TABLE_SIDES;
}

export function seatSidesFrom(seating: Seating, fromSeat: number, sides: number): number {
    const { seatCount } = seating.mode;
    const chair = (chairOf(seating, fromSeat) + sides) % TABLE_SIDES;
    if (chair >= seatCount) {
        throw new RangeError(`No seat sits ${sides} sides from seat ${fromSeat}`);
    }
    return (seating.firstDealerSeat + chair) % seatCount;
}
