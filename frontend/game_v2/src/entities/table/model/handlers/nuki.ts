import { settleMissedWinUnlessRiichiWaitsHidden } from "@/entities/table/lib/furiten";
import { DesyncError } from "@/entities/table/model/desync-error";
import {
    passTileOpenToRon,
    requirePlayer,
    takeFromHand,
    updatePlayer,
} from "@/entities/table/model/helpers";
import { type TableState } from "@/entities/table/model/types";
import { type NukiEvent } from "@/shared/protocol";

export function applyNuki(state: TableState, event: NukiEvent): TableState {
    const passed = passTileOpenToRon(state);
    const player = requirePlayer(passed, event.seat);
    const hand = takeFromHand(player, [event.tileId]);
    if (hand === null) {
        throw new DesyncError(`North ${event.tileId} not found in hand of seat ${event.seat}`);
    }
    return {
        ...passed,
        currentPlayerSeat: event.seat,
        players: updatePlayer(passed.players, event.seat, {
            ...hand,
            ...settleMissedWinUnlessRiichiWaitsHidden(player),
            drawnConcealed: false,
            drawnTileId: null,
            norths: [...player.norths, event.tileId],
        }),
        tileOpenToRon: event.tileId,
    };
}
