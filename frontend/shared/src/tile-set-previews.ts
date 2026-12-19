import fluffyStuffPreviewUrl from "./tile-previews/fluffy-stuff.svg?url";
import roninPreviewUrl from "./tile-previews/ronin.svg?url";
import { type TileSet } from "./tile-sets";

export const TILE_SET_PREVIEWS: Readonly<Record<TileSet, string>> = {
    "fluffy-stuff": fluffyStuffPreviewUrl,
    ronin: roninPreviewUrl,
};
