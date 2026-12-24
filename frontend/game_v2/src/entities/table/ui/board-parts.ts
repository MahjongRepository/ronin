/** The board's root as `GameBoard` renders it, which holds its keys, so a page can give it a focus it lost. */
export const BOARD_SELECTOR = ".game-board";

/** What the panel over the board renders (`GameBoard`'s overlay), so a page can tell whether a result scrolls in it. */
export const BOARD_PANEL_SELECTOR = "[data-board-panel]";

/** The notices' place as `BoardNotices` renders it, which keeps the wheel turned over it for itself. */
export const BOARD_NOTICES_SELECTOR = "[data-board-notices]";

/** The layer a panel over the board stands in, its dim included. */
export const BOARD_OVERLAY_SELECTOR = ".board-overlay";

/** What a press on the table itself never is: the own hand, a seat's plate and the centre, which take their own. */
export const SEAT_PARTS_SELECTOR = '[data-area="bottom-hand"], [data-area="center"], .nameplate';

export const SEAT_VIEW_SELECTOR = ".nameplate, .board-center__score-line--view";

export const WALL_OPENER_SELECTOR = "[data-wall-opener]";

export const DORA_FOCUS_KEY = "dora";

export const BOTTOM_HAND_TILE_SELECTOR = '[data-area="bottom-hand"] [data-tile-id]';
