import { CHARACTERS, CHARACTER_IDS } from "@ronin/shared/characters";
import { describe, expect, it } from "vitest";

import { boardStickers } from "@/entities/table/lib/stickers";
import { FOUR_PLAYER } from "@/shared/game-mode";
import en from "@/shared/i18n/locales/en.json";
import ja from "@/shared/i18n/locales/ja.json";
import ru from "@/shared/i18n/locales/ru.json";

const CATALOGS = { en, ja, ru };

const CATALOGUE_STICKERS = CHARACTER_IDS.flatMap((character) =>
    CHARACTERS[character].stickers.map((face, index) => ({
        character,
        face,
        key: `sticker.${CHARACTERS[character].name}.${index + 1}`,
        sticker: index + 1,
    })),
);

describe("boardStickers", () => {
    it("labels every catalogue sticker of every character in every locale and shows its card", () => {
        const unlabelled = Object.entries(CATALOGS).flatMap(([locale, catalog]) =>
            CATALOGUE_STICKERS.filter(({ key }) => !Object.hasOwn(catalog, key)).map(
                ({ key }) => `${locale}:${key}`,
            ),
        );
        const cards = boardStickers(
            CATALOGUE_STICKERS.map(({ character, sticker }) => ({
                at: 0,
                character,
                lateMs: 0,
                seat: 0,
                sticker,
            })),
            0,
            { firstDealerSeat: 0, mode: FOUR_PLAYER },
        );

        expect(unlabelled).toEqual([]);
        const english = new Map(Object.entries(en));
        expect(cards.map(({ face, label }) => [face, label])).toEqual(
            CATALOGUE_STICKERS.map(({ face, key }) => [face, english.get(key)]),
        );
    });
});
