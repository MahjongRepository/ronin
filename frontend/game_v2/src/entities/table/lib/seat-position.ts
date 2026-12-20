import { type SeatPosition } from "@/entities/table/model/board-types";
import { type GameMode } from "@/shared/game-mode";
import { seatDistance } from "@/shared/protocol";

export function seatPosition(bottomSeat: number, seat: number, mode: GameMode): SeatPosition {
    return mode.screenSlotsByTurnDistance[seatDistance(bottomSeat, seat, mode)];
}
