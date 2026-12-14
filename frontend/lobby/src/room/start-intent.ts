import { isRecord } from "@/api";
import { BOT_LEVELS, type BotLevel } from "@/room/state";

const START_INTENT_KEY = "ronin.room.start_intent";

export const SHORTCUT_BOT_COUNT = 3;

function readLevel(value: unknown): BotLevel | null {
    return BOT_LEVELS.find((level) => level === value) ?? null;
}

/** Remember that the room just created should start at once with three bots of the level. */
export function saveStartIntent(roomId: string, level: BotLevel): void {
    sessionStorage.setItem(START_INTENT_KEY, JSON.stringify({ level, roomId }));
}

/** The level the home shortcut asked for in this room, or null; the entry is gone after the first take. */
export function takeStartIntent(roomId: string): BotLevel | null {
    const raw = sessionStorage.getItem(START_INTENT_KEY);
    if (raw === null) {
        return null;
    }
    sessionStorage.removeItem(START_INTENT_KEY);
    try {
        const parsed: unknown = JSON.parse(raw);
        return isRecord(parsed) && parsed.roomId === roomId ? readLevel(parsed.level) : null;
    } catch {
        return null;
    }
}
