export const CHARACTERS = {
    1: {
        name: "yuki",
        stickers: ["(＾▽＾)ノ", "٩(◕‿◕)۶", "(´∀｀)♡", "ヽ(・∀・)ﾉ", "o(≧▽≦)o", "(b^_^)b"],
    },
    2: {
        name: "hiroshi",
        stickers: [
            "(•̀ᴗ•́)و",
            "(⌐■_■)",
            String.raw`\(^o^)/`,
            "d(・∀・)b",
            "( ˘▽˘)っ旦",
            "┌(・。・)┘♪",
        ],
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
