import { type GameMode } from "@/game-modes";

let handedOver: { readonly mode: GameMode; readonly roomId: string } | null = null;

export function handOverJoinedMode(roomId: string, mode: GameMode): void {
    handedOver = { mode, roomId };
}

export function takeJoinedMode(roomId: string): GameMode | null {
    const taken = handedOver?.roomId === roomId ? handedOver.mode : null;
    handedOver = null;
    return taken;
}
