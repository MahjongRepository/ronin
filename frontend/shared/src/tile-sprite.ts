import { pageTileSet, subscribeTileSet } from "./tile-set";
import { type TileSet } from "./tile-sets";
import fluffyStuffSpriteUrl from "./tile-sprites/fluffy-stuff.svg?url";
import roninSpriteUrl from "./tile-sprites/ronin.svg?url";

const TILE_SPRITE_URLS: Readonly<Record<TileSet, string>> = {
    "fluffy-stuff": fluffyStuffSpriteUrl,
    ronin: roninSpriteUrl,
};

export async function fetchTileSprite(set: TileSet): Promise<string> {
    const response = await fetch(TILE_SPRITE_URLS[set]);
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }
    return response.text();
}

const TILE_SPRITE_CONTAINER_ID = "tile-sprite";

const HEX_INK = /(?<paint>fill|stroke)="(?<ink>#[0-9a-f]{3,8})"/giu;
const SHADED_INK = "color-mix(in srgb, $<ink>, #000 var(--tile-art-shade, 0%))";

function canMixInks(): boolean {
    return globalThis.CSS?.supports("fill", "color-mix(in srgb, #fff, #000 10%)") === true;
}

/**
 * Put the tile sprite's symbols in the document, in one hidden container that replaces any earlier set's, and mark
 * the root so tiles stop showing their names in place of the faces. Throws on markup holding no tile symbol, such as
 * an error page served in its place.
 */
export function injectTileSprite(sprite: string): void {
    const mixesInks = canMixInks();
    const container = document.createElement("div");
    container.id = TILE_SPRITE_CONTAINER_ID;
    container.innerHTML = mixesInks
        ? sprite.replaceAll(HEX_INK, `$<paint>="${SHADED_INK}"`)
        : sprite;
    if (container.querySelector('symbol[id^="tile-"]') === null) {
        throw new Error("the tile sprite holds no tile symbol");
    }
    container.style.display = "none";
    container.setAttribute("aria-hidden", "true");
    document.getElementById(TILE_SPRITE_CONTAINER_ID)?.remove();
    document.body.prepend(container);
    document.documentElement.dataset.tileSprite = "ready";
    document.documentElement.toggleAttribute("data-tile-inks-mixed", mixesInks);
}

let latestRequest: { readonly set: TileSet } | null = null;

async function showTileSprite(set: TileSet): Promise<void> {
    if (set === latestRequest?.set) {
        return;
    }
    const request = { set };
    latestRequest = request;
    try {
        const sprite = await fetchTileSprite(set);
        if (request === latestRequest) {
            injectTileSprite(sprite);
        }
    } catch (error: unknown) {
        if (request === latestRequest) {
            latestRequest = null;
        }
        console.warn("The tile sprite failed to load:", error);
    }
}

export function followTileSprite(): () => void {
    void showTileSprite(pageTileSet());
    return subscribeTileSet((set) => void showTileSprite(set));
}
