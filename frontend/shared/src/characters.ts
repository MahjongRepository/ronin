export const DEFAULT_CHARACTER = "yuki";

export const CHARACTER_IDS = [DEFAULT_CHARACTER, "hiroshi"] as const;

export type CharacterId = (typeof CHARACTER_IDS)[number];

export function isCharacterId(value: unknown): value is CharacterId {
    return CHARACTER_IDS.some((id) => id === value);
}
