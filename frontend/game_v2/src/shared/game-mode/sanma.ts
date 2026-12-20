import { FOUR_PLAYER } from "./four-player";
import { type GameMode } from "./types";

const ONE_MAN_KIND = 0;
const NINE_MAN_KIND = 8;

export const SANMA: GameMode = {
    doraKindByIndicatorKind: FOUR_PLAYER.doraKindByIndicatorKind.map((doraKind, indicatorKind) =>
        indicatorKind === ONE_MAN_KIND ? NINE_MAN_KIND : doraKind,
    ),
    honbaPoints: 200,
    id: "sanma",
    isExportableForReview: false,
    nameKey: "game.type.sanma",
    placeCount: 3,
    riichiStickPoints: 1000,
    screenSlotsByTurnDistance: ["bottom", "right", "top"],
    seatCount: 3,
    setsNorthsAside: true,
    storedGameTypes: ["sanma_hanchan"],
    tileKinds: FOUR_PLAYER.tileKinds.filter(
        (kind) => kind <= ONE_MAN_KIND || kind >= NINE_MAN_KIND,
    ),
};
