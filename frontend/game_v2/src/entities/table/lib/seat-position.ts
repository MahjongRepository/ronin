import { SEAT_POSITIONS, type SeatPosition } from "@/entities/table/model/board-types";
import { type Seating, seatSidesFrom, sidesApart } from "@/shared/game-mode";

export function seatPosition(seating: Seating, bottomSeat: number, seat: number): SeatPosition {
    return SEAT_POSITIONS[sidesApart(seating, bottomSeat, seat)];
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
