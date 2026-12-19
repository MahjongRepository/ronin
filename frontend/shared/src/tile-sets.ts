/** The tile face sets the board can draw; the first is the default and the one the game server's tile images use. */
export const TILE_SETS = ["ronin", "fluffy-stuff"] as const;
export type TileSet = (typeof TILE_SETS)[number];

export const DEFAULT_TILE_SET: TileSet = TILE_SETS[0];
