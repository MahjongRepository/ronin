export const CHARACTER_IDS = ["yuki", "hiroshi"] as const;

export type CharacterId = (typeof CHARACTER_IDS)[number];

export const DEFAULT_CHARACTER: CharacterId = "yuki";

export function isCharacterId(value: unknown): value is CharacterId {
    return CHARACTER_IDS.some((id) => id === value);
}
