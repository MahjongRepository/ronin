/** The faces the board draws: the live game, replays and the storybook. */
const BOARD_TILE_SET = "ronin-gloss" as const;
/** The flat faces: the hand analysis page, the game server's tile images and the surround's wallpaper. */
const FLAT_TILE_SET = "ronin" as const;
const TILE_SETS = [BOARD_TILE_SET, FLAT_TILE_SET] as const;
export { BOARD_TILE_SET, FLAT_TILE_SET, TILE_SETS };
