import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
    FACE_ART_VIEW,
    type FaceBox,
    type FaceSuit,
    flatCardBox,
} from "../src/entities/tile/lib/tile-body.ts";

const TILE_KIT_OUTPUT = resolve(
    import.meta.dirname,
    "../../../backend/game_v2/internal/tileimage/kit.svg",
);

const BACK_SYMBOL = "back";
const BACK_CARD_SUIT: FaceSuit = "p";
const RIM_SHARE = 0.025;

interface CardPaint {
    readonly fill: string;
    readonly rim: string;
}

interface KitSources {
    readonly sprite: string;
    readonly theme: string;
    readonly tileStyles: string;
}

async function readKitSources(faceSet: string): Promise<KitSources> {
    const [sprite, theme, tileStyles] = await Promise.all(
        [
            `../src/assets/tiles/sprites/${faceSet}.svg`,
            "../src/styles/_theme.scss",
            "../src/styles/_tile.scss",
        ].map((path) => readFile(resolve(import.meta.dirname, path), "utf8")),
    );
    return { sprite, theme, tileStyles };
}

/**
 * The flat tile kit the game server draws tile images from: one self-contained symbol per face and one for the back,
 * each a card in its suit's art frame painted in the theme's literal colours, so a standalone SVG needs no stylesheet.
 */
function buildTileKit({ sprite, theme, tileStyles }: KitSources): string {
    const cornerShare = Number(scssVariable(tileStyles, "corner-share"));
    const facePaint = {
        fill: themeColour(theme, "tile-face"),
        rim: themeColour(theme, "tile-face-rim"),
    };
    const backPaint = { fill: themeColour(theme, "back"), rim: themeColour(theme, "back-shade") };
    const faces = spriteFaces(sprite).map(({ face, inner, viewBox }) => {
        const card = flatCardBox(suitOf(face));
        const art = `<svg x="0" y="0" width="${FACE_ART_VIEW.width}" height="${FACE_ART_VIEW.height}" viewBox="${viewBox}">${inner}</svg>`;
        return kitSymbol(face, card, `${cardRect(card, facePaint, cornerShare)}${art}`);
    });
    const backCard = flatCardBox(BACK_CARD_SUIT);
    const back = kitSymbol(BACK_SYMBOL, backCard, cardRect(backCard, backPaint, cornerShare));
    return [
        '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">',
        ...faces,
        back,
        "</svg>",
        "",
    ].join("\n");
}

interface SpriteFace {
    readonly face: string;
    readonly inner: string;
    readonly viewBox: string;
}

function spriteFaces(sprite: string): readonly SpriteFace[] {
    const symbols = sprite.matchAll(
        /<symbol id="tile-(?<face>[0-9][mpsz])" viewBox="(?<viewBox>[^"]+)">(?<inner>.*?)<\/symbol>/gs,
    );
    const faces = [...symbols].map(({ groups }) => ({
        face: groups?.face ?? "",
        inner: groups?.inner ?? "",
        viewBox: groups?.viewBox ?? "",
    }));
    if (faces.length === 0) {
        throw new Error("the tile sprite holds no tile symbol");
    }
    return faces;
}

function suitOf(face: string): FaceSuit {
    const suit = face.at(-1);
    if (suit === "m" || suit === "p" || suit === "s" || suit === "z") {
        return suit;
    }
    throw new Error(`not a tile face: ${face}`);
}

function kitSymbol(id: string, card: FaceBox, content: string): string {
    return `<symbol id="t-${id}" viewBox="${numbers(card.left, card.top, card.width, card.height)}">${content}</symbol>`;
}

function cardRect(card: FaceBox, { fill, rim }: CardPaint, cornerShare: number): string {
    const stroke = card.width * RIM_SHARE;
    const left = round(card.left + stroke / 2);
    const top = round(card.top + stroke / 2);
    const width = round(card.width - stroke);
    const height = round(card.height - stroke);
    const radius = round(card.width * cornerShare - stroke / 2);
    return `<rect x="${left}" y="${top}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" stroke="${rim}" stroke-width="${round(stroke)}"/>`;
}

function numbers(...values: readonly number[]): string {
    return values.map(round).join(" ");
}

function round(value: number): number {
    return Math.round(value * 100) / 100;
}

function themeColour(theme: string, token: string): string {
    const match = new RegExp(`--ronin-${token}:\\s*(#[0-9a-f]{6});`).exec(theme);
    if (match === null) {
        throw new Error(`the theme holds no hex colour --ronin-${token}`);
    }
    return match[1];
}

function scssVariable(styles: string, name: string): string {
    const match = new RegExp(`^\\$${name}:\\s*([^;]+);`, "m").exec(styles);
    if (match === null) {
        throw new Error(`the tile styles hold no $${name}`);
    }
    return match[1];
}

async function readCommittedKit(): Promise<string> {
    return readFile(TILE_KIT_OUTPUT, "utf8");
}

export { TILE_KIT_OUTPUT, buildTileKit, readCommittedKit, readKitSources };
