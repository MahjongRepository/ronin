import { reportI18nError } from "./i18n";
import { isMessageKey, t } from "./shared-i18n";

/** Tile face names matching sprite symbol IDs. */
export const TILE_FACES = [
    "1m",
    "2m",
    "3m",
    "4m",
    "5m",
    "0m",
    "6m",
    "7m",
    "8m",
    "9m",
    "1p",
    "2p",
    "3p",
    "4p",
    "5p",
    "0p",
    "6p",
    "7p",
    "8p",
    "9p",
    "1s",
    "2s",
    "3s",
    "4s",
    "5s",
    "0s",
    "6s",
    "7s",
    "8s",
    "9s",
    "1z",
    "2z",
    "3z",
    "4z",
    "5z",
    "6z",
    "7z",
] as const;

export type TileFace = (typeof TILE_FACES)[number];

export function isTileFace(value: unknown): value is TileFace {
    return TILE_FACES.some((face) => face === value);
}

const SUIT_ORDER = "mpsz";
const RANKS_PER_SUIT = 10;
const RED_FIVE_RANK = 4.5;

function faceOrder(face: TileFace): number {
    const rank = face.charAt(0);
    const suit = face.charAt(1);
    return (
        SUIT_ORDER.indexOf(suit) * RANKS_PER_SUIT + (rank === "0" ? RED_FIVE_RANK : Number(rank))
    );
}

export function compareFaces(first: TileFace, second: TileFace): number {
    return faceOrder(first) - faceOrder(second);
}

export function facesNotation(held: readonly TileFace[], drawn: TileFace | null): string {
    const faces = drawn === null ? held : [...held, drawn];
    return faces
        .map((face, index) => {
            const [digit, suit] = face;
            return faces[index + 1]?.[1] === suit && index + 1 !== held.length ? digit : face;
        })
        .join("");
}

export function plainFace(face: TileFace): TileFace {
    switch (face) {
        case "0m": {
            return "5m";
        }
        case "0p": {
            return "5p";
        }
        case "0s": {
            return "5s";
        }
        default: {
            return face;
        }
    }
}

export function spokenTileName(face: TileFace): string {
    const [rank, suit] = face;
    const key = `tile.spoken.${suit}${rank}`;
    if (isMessageKey(key)) {
        return t(key);
    }
    reportI18nError(key, "unknown tile face");
    return t("tile.unknown");
}
