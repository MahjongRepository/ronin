import { isRecord } from "@/api";
import { BOT_LEVELS, type BotLevel } from "@/room/state";

const START_INTENT_KEY = "ronin.room.start_intent";

export const SHORTCUT_BOT_COUNT = 3;

function readLevel(value: unknown): BotLevel | null {
    return BOT_LEVELS.find((level) => level === value) ?? null;
}

function readIntent(raw: string, roomId: string): BotLevel | null {
    try {
        const parsed: unknown = JSON.parse(raw);
        return isRecord(parsed) && parsed.roomId === roomId ? readLevel(parsed.level) : null;
    } catch {
        return null;
    }
}

/**
 * Remember that the room just created should start at once with three bots of the level. Storage the browser refuses
 * keeps nothing, so the room opens for manual play.
 */
export function saveStartIntent(roomId: string, level: BotLevel): void {
    try {
        sessionStorage.setItem(START_INTENT_KEY, JSON.stringify({ level, roomId }));
    } catch (error: unknown) {
        console.warn(
            "The bot shortcut's start could not be kept in unavailable session storage:",
            error,
        );
    }
}

/**
 * The level the home shortcut asked for in this room, or null; the entry is gone after the first take. Storage the
 * browser refuses, on read or removal, gives null, so the room never starts on its own.
 */
export function takeStartIntent(roomId: string): BotLevel | null {
    try {
        const raw = sessionStorage.getItem(START_INTENT_KEY);
        sessionStorage.removeItem(START_INTENT_KEY);
        return raw === null ? null : readIntent(raw, roomId);
    } catch (error: unknown) {
        console.warn(
            "The bot shortcut's start could not be read from unavailable session storage:",
            error,
        );
        return null;
    }
}
