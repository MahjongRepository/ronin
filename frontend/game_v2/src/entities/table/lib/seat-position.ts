import { SEAT_POSITIONS, type SeatPosition } from "@/entities/table/model/board-types";
import { type Seating, seatSidesFrom, sidesApart } from "@/shared/game-mode";

export function seatPosition(seating: Seating, bottomSeat: number, seat: number): SeatPosition {
    const sides = sidesApart(seating, bottomSeat, seat);
    const position = SEAT_POSITIONS[sides];
    if (position === undefined) {
        throw new RangeError(
            `No side of the board lies ${sides} from the bottom, for seat ${seat}`,
        );
    }
    return position;
}

export function seatAtPosition(
    seating: Seating,
    bottomSeat: number,
    position: SeatPosition,
): number {
    return seatSidesFrom(seating, bottomSeat, SEAT_POSITIONS.indexOf(position));
}

export function atPosition<Seated extends { readonly position: SeatPosition }>(
    seated: readonly Seated[],
    position: SeatPosition,
): Seated | undefined {
    return seated.find((item) => item.position === position);
}
