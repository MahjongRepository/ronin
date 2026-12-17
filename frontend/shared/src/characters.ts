export const CHARACTERS = {
    1: {
        name: "yuki",
        stickers: ["(＾▽＾)ノ", "Σ(°ロ°)", "(´∀｀)♡", "(T_T)", "o(≧▽≦)o", "(눈_눈)"],
    },
    2: {
        name: "hiroshi",
        stickers: ["(・ω・)ノ", "(⌐■_■)", String.raw`¯\_(ツ)_/¯`, "d(・∀・)b", "(O_O)", "(￢_￢)"],
    },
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

export type StickerId = number;

export function characterStickers(id: CharacterId): readonly string[] {
    return CHARACTERS[id].stickers;
}
