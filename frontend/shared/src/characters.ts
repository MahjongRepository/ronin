export const CHARACTERS = {
    1: { name: "yuki" },
    2: { name: "hiroshi" },
} as const;

export type CharacterId = keyof typeof CHARACTERS;

export type CharacterName = (typeof CHARACTERS)[CharacterId]["name"];

export const CHARACTER_IDS = [1, 2] as const satisfies readonly CharacterId[];

export const DEFAULT_CHARACTER: CharacterId = 1;

export function isCharacterId(value: unknown): value is CharacterId {
    return CHARACTER_IDS.some((id) => id === value);
}

export function characterName(id: CharacterId): CharacterName {
    return CHARACTERS[id].name;
}
