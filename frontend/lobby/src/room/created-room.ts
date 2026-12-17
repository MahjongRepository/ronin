import { type RoomConfig, type RoomPreview } from "@/room/state";

export interface CreatedRoom {
    readonly config: RoomConfig;
    readonly preview: RoomPreview | null;
}

let handedOver: { readonly roomId: string; readonly room: CreatedRoom } | null = null;

/** Keep the room the lobby just created for the room view's next mount, in memory only, so a reload asks the server. */
export function handOverCreatedRoom(roomId: string, room: CreatedRoom): void {
    handedOver = { room, roomId };
}

/** Take the room handed over for `roomId`; any handed room is spent, whichever room it was for. */
export function takeCreatedRoom(roomId: string): CreatedRoom | null {
    const taken = handedOver?.roomId === roomId ? handedOver.room : null;
    handedOver = null;
    return taken;
}
