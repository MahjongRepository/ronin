import { type LiveClient, type PlayDisplay } from "@/entities/client";

export function compassScores(display: PlayDisplay): string[] | undefined {
    return display.board?.nameplates.map((plate) => plate.score);
}

export function viewerTiles(state: LiveClient): readonly number[] {
    return state.table.players.find((player) => player.seat === state.viewerSeat)?.tiles ?? [];
}
