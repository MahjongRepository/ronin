import { type Page } from "playwright";

import {
    type Box,
    type GroupedBox,
    type GroupedQuad,
    type Point,
    type Size,
    describeSize,
} from "./boxes.ts";

/**
 * A shown play switch: its box, the state it announces, and how it shows it apart from colour (its lamp, the key's
 * corner dot, drawn only while on) and by its fill (the lamp's background not transparent).
 */
export interface SwitchMeasure {
    readonly box: Box;
    readonly checked: boolean;
    readonly lit: boolean;
    readonly filled: boolean;
}

export interface BoardMeasure {
    readonly board: Box;
    readonly chrome: string | null;
    readonly boardScroll: Size;
    readonly boardClient: Size;
    readonly aside: {
        readonly box: Box;
        readonly scroll: Size;
        readonly overflowY: string;
        /** A storybook's switches, which lie below the board, the page scrolling to them. */
        readonly story: boolean;
    } | null;
    readonly overlay: {
        readonly box: Box;
        readonly scroll: Size;
        readonly client: Size;
        /** The panel's shown controls, which nothing may cover though a notice may stand over the panel. */
        readonly controls: readonly Box[];
    } | null;
    readonly tiles: readonly GroupedBox[];
    readonly tilesClearOfPlates: readonly GroupedBox[];
    readonly hiddenTiles: number;
    /** The board's parts that never overlap, by group; not the cog, which reserves no room and stands over them. */
    readonly grouped: readonly GroupedBox[];
    readonly localTiles: readonly Box[];
    /**
     * The local hand tiles' slots (each tile's `.hand-tile`, its tap target), as painted: a held-back face's recess
     * inside its slot does not shrink them, any transform of the slot or above it does; NaN for a tile with no slot.
     */
    readonly localTileSizes: readonly Size[];
    /** Every board tile but the local hand's and the decision buttons': rivers, other seats, melds, dora. */
    readonly otherTiles: readonly Box[];
    readonly actions: readonly Box[];
    /** The decision's band and its buttons, which must sit wholly in its box, never scrolled or clipped. */
    readonly decisionBand: {
        readonly box: Box;
        readonly buttons: readonly Box[];
    } | null;
    /** Text that shows whole or not at all (the status's word, a name's end, a plate's marks), clipped. */
    readonly clippedWords: readonly string[];
    /** The calls shown by their seats. */
    readonly callouts: readonly Box[];
    readonly calloutPeaks: readonly Box[];
    readonly calloutEntranceFound: boolean;
    readonly riichiCalls: readonly { readonly callout: Box; readonly tile: Box }[];
    /** What an open offer refers to: the latest discard, a kan a chankan offer may rob. */
    /** The decision timer's slot. */
    readonly timer: Box | null;
    readonly timerDigits: Box | null;
    readonly pass: Box | null;
    /** The decision's first toggle (riichi), pressed or not. */
    readonly toggle: Box | null;
    /** The play switches on the band. */
    readonly switches: readonly SwitchMeasure[];
    /** The table's surface and zones, which run on under the page's insets toward the screen's edges. */
    readonly zones: Box | null;
    readonly fonts: readonly { readonly name: string; readonly px: number }[];
    readonly centerTexts: readonly GroupedBox[];
    readonly compassDora: {
        readonly indicators: readonly Box[];
        readonly rivers: readonly GroupedBox[];
    } | null;
    readonly family: string;
    /** The play switches' form the geometry emitted (`data-board-switches`). */
    readonly switchesForm: string;
    readonly furiten: Box | null;
    readonly noticesField: Box | null;
    readonly reservedToastsPlace: Box | null;
    readonly nameplates: readonly Box[];
    /** Each badge by its seat's position, whose fixed place the decisions stories compare across checkpoints. */
    readonly badges: readonly GroupedBox[];
    /** Each badge's pill, by seat. */
    readonly platePills: readonly GroupedBox[];
    readonly waitsRows: readonly GroupedBox[];
    /** Each badge's riichi stick under its pill while one stands, by seat. */
    /** The rivers' tiles by seat, and every opponent strip's tiles (hand and melds) by seat. */
    readonly riverTiles: readonly GroupedBox[];
    /** The rivers' tiles by seat, less the latest discard, which lies apart from its slot toward its seat. */
    readonly settledRiverTiles: readonly GroupedBox[];
    /** The rivers' tiles by seat, the latest discard at its row's slot, without the gap it lies apart by. */
    readonly restingRiverTiles: readonly GroupedBox[];
    /** The rivers' tiles by seat, each its corners as the table's camera shows them, clockwise from its top left. */
    readonly riverQuads: readonly GroupedQuad[];
    readonly stripTiles: readonly GroupedBox[];
    readonly topStackTiles: readonly Box[];
    /** Each side seat's melds as drawn, their tiles' edges included, down the screen. */
    readonly sideMelds: readonly GroupedBox[];
    /** The top strip's stacked kan tiles as drawn, their edges included. */
    readonly topStackBodies: readonly Box[];
    readonly cutNames: readonly string[];
    readonly wrappedNames: readonly string[];
    /**
     * Each side strip's full hand (fourteen tiles, the drawn one apart) as its place reserves it, by seat: its corners as
     * the table's camera shows them, clockwise from its top left, none when its lengths could not be read.
     */
    readonly handReach: readonly GroupedQuad[];
    /**
     * The laid widths, before the frames turn them, of a river tile, of every opponent's concealed hand tile and of the
     * widest own hand tile, unrounded (a held-back tile's recess never counts).
     */
    readonly tileScale: {
        readonly river: number | null;
        readonly hands: readonly number[];
        readonly own: number | null;
    };
    /** Whether the board keeps a place for set-aside Norths, laid or not. */
    readonly keepsNorths: boolean;
    /** Whether the board racks set-aside Norths by their owners' plates. */
    readonly racksNorths: boolean;
    readonly northsTileWidths: readonly number[];
    /** The player's sticker button. */
    readonly stickerButton: readonly Box[];
    /** The labels counting a seat's set-aside Norths, by seat. */
    readonly northsCounts: readonly GroupedBox[];
    readonly center: Box | null;
    /** The centre's corners as the table's camera shows them, clockwise from its top left. */
    readonly centerQuad: readonly Point[] | null;
    readonly opponentFaces: readonly Box[];
    /** The share of a lying tile's width its edge reaches below its face, as the board's geometry writes it. */
    readonly edgeShare: number;
    /** The page's own buttons on the board: the settings cog and the way out, which a panel over the board may cover. */
    readonly menu: readonly Box[];
}

export function measureBoard(page: Page): Promise<BoardMeasure> {
    return page.evaluate(({ centerTextSelectors, fontSelectors }) => {
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function box(element: Element): Box {
            const rect = element.getBoundingClientRect();
            return {
                height: rect.height,
                left: rect.left + window.scrollX,
                top: rect.top + window.scrollY,
                width: rect.width,
            };
        }
        /**
         * The board's content size, without the zones: the surface and its zones run on under a page's safe-area
         * insets past the board's box by design (the spec's Surface), decoration that takes no input.
         */
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function contentScroll(element: Element): Size {
            const zones = element.querySelector(".board-zones");
            if (!(zones instanceof HTMLElement)) {
                return { height: element.scrollHeight, width: element.scrollWidth };
            }
            zones.style.display = "none";
            const size = { height: element.scrollHeight, width: element.scrollWidth };
            zones.style.removeProperty("display");
            return size;
        }
        const board = document.querySelector(".game-board");
        if (board === null) {
            throw new Error("no .game-board");
        }
        const calloutEntrance = "callout-show";
        const tableTiles = [...board.querySelectorAll(".tile")].filter(
            (tile) =>
                tile.closest(".board-overlay") === null &&
                tile.closest(".decision-controls__tiles") === null &&
                tile.closest(".board-waits") === null,
        );
        const tilesByArea = tableTiles.map((tile) => {
            const area = tile.closest("[data-area], .board-dora:not(.board-dora--compass)");
            return {
                box: box(tile),
                group: area?.getAttribute("data-area") ?? "dora",
            };
        });
        const tilesClearOfPlates = tilesByArea.filter(
            (_tile, index) => tableTiles[index].closest(".discard-row:nth-child(n + 4)") === null,
        );
        const grouped = [...tilesByArea];
        for (const center of board.querySelectorAll(".board-center")) {
            grouped.push({ box: box(center), group: "center" });
        }
        for (const dora of board.querySelectorAll(".board-dora:not(.board-dora--compass)")) {
            grouped.push({ box: box(dora), group: "dora" });
        }
        const nameplates = [...board.querySelectorAll(".nameplate")]
            .filter((plate) => plate.checkVisibility())
            .map((plate) => ({
                box: box(plate),
                group: plate.className.split(" ")[1] ?? "nameplate",
            }));
        const onPhone = board.getAttribute("data-board-family") === "phone";
        const onePillBadges = new Set(["nameplate--top", "nameplate--bottom"]);
        grouped.push(
            ...nameplates.map((plate) => {
                const pill =
                    (onPhone && onePillBadges.has(plate.group)) ||
                    plate.group === "nameplate--bottom"
                        ? board.querySelector(`.${plate.group} .nameplate__pill`)
                        : null;
                return pill === null ? plate : { ...plate, box: box(pill) };
            }),
        );
        const furitenMark = board.querySelector(".board-furiten");
        if (furitenMark !== null) {
            grouped.push({ box: box(furitenMark), group: "furiten" });
        }
        const noticesField = board.querySelector(".board-notices");
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function seatOf(element: Element, frame: string): string {
            return (
                /--(?<seat>bottom|right|top|left)\b/u.exec(element.closest(frame)?.className ?? "")
                    ?.groups?.seat ?? ""
            );
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function bySeat(within: Element, selector: string, frame: string): GroupedBox[] {
            return [...within.querySelectorAll(selector)].map((element) => ({
                box: box(element),
                group: seatOf(element, frame),
            }));
        }
        const centerElement = board.querySelector(".board-center");
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function cornersOf(element: Element): Point[] {
            return [
                ["0", "0"],
                ["100%", "0"],
                ["100%", "100%"],
                ["0", "100%"],
            ].map(([left, top]) => {
                const probe = document.createElement("span");
                probe.style.cssText = `position:absolute;left:${left};top:${top};width:0;height:0`;
                element.append(probe);
                const rect = probe.getBoundingClientRect();
                probe.remove();
                return { left: rect.left + window.scrollX, top: rect.top + window.scrollY };
            });
        }
        // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, outside the script's scope
        function tileWidth(tile: HTMLElement): number {
            const share = Number.parseFloat(tile.style.getPropertyValue("--slot-across-share"));
            const { height, width } = getComputedStyle(tile);
            const inSideRiver = tile.closest(".board-river--left, .board-river--right") !== null;
            const across = Number.parseFloat(inSideRiver ? height : width);
            return across / (Number.isFinite(share) && share > 0 ? share : 1);
        }
        function measureRestingRiver(within: Element): GroupedBox[] {
            const resting = document.createElement("style");
            resting.textContent =
                ".board-river .discard-tile--last { translate: none !important; }";
            document.head.append(resting);
            const tiles = bySeat(within, ".board-river .tile", ".board-river");
            resting.remove();
            return tiles;
        }
        const decisionActions = [
            ...board.querySelectorAll(".board-actions .decision-controls__action"),
        ].map(box);
        const timerElement = board.querySelector(".board-actions .decision-timer");
        for (const action of [
            ...decisionActions,
            ...(timerElement === null ? [] : [box(timerElement)]),
        ]) {
            grouped.push({ box: action, group: "actions" });
        }
        const switchElements = [...board.querySelectorAll(".play-switch")].filter(
            (element) => element.getClientRects().length > 0,
        );
        for (const element of switchElements) {
            grouped.push({ box: box(element), group: "switches" });
        }
        const switches = switchElements.map((element) => {
            const lamp = element.querySelector(".play-switch__lamp");
            const lampBox = lamp?.getBoundingClientRect();
            const fill = lamp === null ? "" : getComputedStyle(lamp).backgroundColor;
            return {
                box: box(element),
                checked: element.getAttribute("aria-checked") === "true",
                filled: fill !== "" && fill !== "transparent" && fill !== "rgba(0, 0, 0, 0)",
                lit: lampBox !== undefined && lampBox.width > 0 && lampBox.height > 0,
            };
        });
        const zones = board.querySelector(".board-zones");
        const layoutBox = box(board.querySelector(".board-layout") ?? board);
        const boardStyle = getComputedStyle(board);
        const [toastsLeft, toastsTop, toastsWidth, toastsHeight] = [
            "--geo-toasts-left",
            "--geo-toasts-top",
            "--geo-toasts-w",
            "--geo-toasts-height",
        ].map((name) => Number.parseFloat(boardStyle.getPropertyValue(name)));
        const resultActions = [
            ...board.querySelectorAll(
                ".board-overlay .round-end-result__confirm:not(.round-end-result__ghost)",
            ),
        ].map(box);
        const actions = [...decisionActions, ...resultActions];
        const band = board.querySelector(".board-actions");
        const pass = band?.querySelector(".decision-controls__action--pass");
        const timer = board.querySelector(".board-actions .decision-timer");
        const timerDigits = timer?.querySelector(".decision-timer__digits");
        const toggle = board.querySelector(
            ".board-actions .decision-controls__action[aria-pressed]",
        );
        const wholeWords = [".nameplate .player-name__tail"].join(", ");
        const clippedWords = [...board.querySelectorAll(wholeWords)]
            .filter((word) => {
                const shown = word.getBoundingClientRect();
                if (shown.width === 0) {
                    return false;
                }
                const clips = [".nameplate__name", ".nameplate"].flatMap(
                    (selector) => word.parentElement?.closest(selector) ?? [],
                );
                if (clips.some((clip) => clip.getBoundingClientRect().width <= 1)) {
                    return false;
                }
                const inside = clips.every((clip) => {
                    const outer = clip.getBoundingClientRect();
                    return (
                        shown.left >= outer.left - 1 &&
                        shown.right <= outer.right + 1 &&
                        shown.top >= outer.top - 1 &&
                        shown.bottom <= outer.bottom + 1
                    );
                });
                return !inside || word.scrollWidth > word.clientWidth + 1;
            })
            .map((word) => `${word.className.split(" ")[0]} "${word.textContent.trim()}"`);
        const aside = document.querySelector(".board-page__aside");
        const overlay = board.querySelector(".board-overlay__panel");
        const handReach = ["left", "right"].flatMap((seat) => {
            const strip = board.querySelector(`.board-strip--${seat} > .board-strip__frame`);
            if (strip === null) {
                return [];
            }
            const style = getComputedStyle(strip);
            const reach = Number.parseFloat(style.getPropertyValue("--geo-full-reach"));
            const depth = Number.parseFloat(style.getPropertyValue("--bh"));
            if (!Number.isFinite(reach) || !Number.isFinite(depth)) {
                return [{ group: seat, quad: [] }];
            }
            const probe = document.createElement("div");
            probe.style.cssText = `position: absolute; left: 0; bottom: 0; width: ${reach}px; height: ${depth}px;`;
            strip.append(probe);
            const quad = cornersOf(probe);
            probe.remove();
            return [{ group: seat, quad }];
        });
        const riverTile = board.querySelector<HTMLElement>(
            ".board-river .tile:not(.discard-tile-riichi .tile)",
        );
        const ownWidths = [
            ...board.querySelectorAll<HTMLElement>(".board-local .board-area--bottom-hand .tile"),
        ].map((tile) => Number.parseFloat(getComputedStyle(tile).width));
        const tileScale = {
            hands: [
                ...board.querySelectorAll<HTMLElement>(".board-strip [data-area$='-hand'] .tile"),
            ].map(tileWidth),
            own: ownWidths.length === 0 ? null : Math.max(...ownWidths),
            river: riverTile === null ? null : tileWidth(riverTile),
        };
        const names = [...board.querySelectorAll(".nameplate .player-name")];
        const wrappedNames = names
            .filter(
                (name) =>
                    name.scrollHeight > Number.parseFloat(getComputedStyle(name).lineHeight) + 1,
            )
            .map((name) => name.textContent.trim());
        const cutNames = names
            .filter((name) => {
                const head = name.querySelector(".player-name__head");
                return (
                    name.scrollHeight > name.clientHeight + 1 ||
                    (head !== null && head.scrollWidth > head.clientWidth + 1)
                );
            })
            .map((name) => name.getAttribute("title") ?? "");
        const localTileElements = [
            ...board.querySelectorAll(".board-local .board-area--bottom-hand .tile"),
        ];
        const menu = [...board.querySelectorAll(".game-menu__toggle, .leave-button")].map(box);
        const centerTexts = [...board.querySelectorAll(centerTextSelectors)].map(
            (element, index) => ({
                box: box(element),
                group: `${element.className.split(" ")[0]}#${index}`,
            }),
        );
        const fonts = [...board.querySelectorAll(fontSelectors)].map((element) => ({
            name: element.className.split(" ")[0],
            px: Number.parseFloat(getComputedStyle(element).fontSize),
        }));
        return {
            actions,
            aside:
                aside === null
                    ? null
                    : {
                          box: box(aside),
                          overflowY: getComputedStyle(aside).overflowY,
                          scroll: { height: aside.scrollHeight, width: aside.scrollWidth },
                          story: aside.closest(".board-storybook, .decisions-storybook") !== null,
                      },
            badges: bySeat(board, ".nameplate", ".nameplate"),
            board: box(board),
            boardClient: { height: board.clientHeight, width: board.clientWidth },
            boardScroll: contentScroll(board),
            calloutEntranceFound: [...document.styleSheets].some((sheet) =>
                [...sheet.cssRules].some(
                    (rule) => rule instanceof CSSKeyframesRule && rule.name === calloutEntrance,
                ),
            ),
            calloutPeaks: [...board.querySelectorAll(".board-callout")].map((callout) => {
                const peak = callout.cloneNode(true) as HTMLElement;
                peak.style.animation = `${calloutEntrance} 1s paused both`;
                callout.after(peak);
                const peakBox = box(peak);
                peak.remove();
                return peakBox;
            }),
            callouts: [...board.querySelectorAll(".board-callout")].map(box),
            center: centerElement === null ? null : box(centerElement),
            centerQuad: centerElement === null ? null : cornersOf(centerElement),
            centerTexts,
            chrome: board.getAttribute("data-board-chrome"),
            clippedWords,
            compassDora: board.hasAttribute("data-compass-dora")
                ? {
                      indicators: [...board.querySelectorAll(".board-dora .tile__body")].map(box),
                      rivers: bySeat(board, ".board-river .tile__body", ".board-river"),
                  }
                : null,
            cutNames,
            decisionBand: band === null ? null : { box: box(band), buttons: decisionActions },
            edgeShare: Number.parseFloat(
                getComputedStyle(board).getPropertyValue("--tile-edge-share"),
            ),
            family: board.getAttribute("data-board-family") ?? "",
            fonts,
            furiten: furitenMark === null ? null : box(furitenMark),
            grouped,
            handReach,
            hiddenTiles: tableTiles.filter(
                (tile) =>
                    !tile.checkVisibility({
                        opacityProperty: true,
                        visibilityProperty: true,
                    }),
            ).length,
            keepsNorths: board.querySelector(".board-norths") !== null,
            localTileSizes: localTileElements.map((tile) => {
                const slot = tile.closest(".hand-tile");
                return slot === null ? { height: Number.NaN, width: Number.NaN } : box(slot);
            }),
            localTiles: localTileElements.map(box),
            menu,
            nameplates: nameplates.map((plate) => plate.box),
            northsCounts: bySeat(board, ".board-norths__count", ".board-norths"),
            northsTileWidths: [
                ...board.querySelectorAll<HTMLElement>(
                    ".board-table .norths .tile, .board-local .norths .tile",
                ),
            ].map(tileWidth),
            noticesField: noticesField === null ? null : box(noticesField),
            opponentFaces: [...board.querySelectorAll(".board-strip .tile:not(.tile-back)")].map(
                box,
            ),
            otherTiles: tableTiles
                .filter((tile) => tile.closest(".board-area--bottom-hand, .board-actions") === null)
                .map(box),
            overlay:
                overlay === null
                    ? null
                    : {
                          box: box(overlay),
                          client: {
                              height: overlay.clientHeight,
                              width: overlay.clientWidth,
                          },
                          controls: [...overlay.querySelectorAll("button, a[href]")]
                              .filter((control) => control.getClientRects().length > 0)
                              .map(box),
                          scroll: {
                              height: overlay.scrollHeight,
                              width: overlay.scrollWidth,
                          },
                      },
            pass: pass ? box(pass) : null,
            platePills: bySeat(board, ".nameplate__pill", ".nameplate").filter(
                ({ box: part }) => part.width > 0 && part.height > 0,
            ),
            racksNorths: board.querySelector(".board-rack") !== null,
            reservedToastsPlace: [toastsLeft, toastsTop, toastsWidth, toastsHeight].every(
                Number.isFinite,
            )
                ? {
                      height: toastsHeight ?? 0,
                      left: layoutBox.left + (toastsLeft ?? 0),
                      top: layoutBox.top + (toastsTop ?? 0),
                      width: toastsWidth ?? 0,
                  }
                : null,
            restingRiverTiles: measureRestingRiver(board),
            riichiCalls: ["bottom", "right", "top", "left"].flatMap((seat) => {
                const callout = board.querySelector(
                    `.board-callout--riichi.board-callout--${seat}`,
                );
                const tile = board.querySelector(
                    `.board-river--${seat} .discard-tile-riichi .tile__body`,
                );
                return callout === null || tile === null
                    ? []
                    : [{ callout: box(callout), tile: box(tile) }];
            }),
            riverQuads: [...board.querySelectorAll(".board-river .tile")].map((tile) => ({
                group: seatOf(tile, ".board-river"),
                quad: cornersOf(tile),
            })),
            riverTiles: bySeat(board, ".board-river .tile", ".board-river"),
            settledRiverTiles: bySeat(
                board,
                ".board-river :not(.discard-tile--last) > .tile",
                ".board-river",
            ),
            sideMelds: [
                ...board.querySelectorAll(":is(.board-strip--left, .board-strip--right) .meld"),
            ].map((meld) => {
                const bodies = [...meld.querySelectorAll(".tile__body")].map(box);
                const top = Math.min(...bodies.map((body) => body.top));
                const left = Math.min(...bodies.map((body) => body.left));
                return {
                    box: {
                        height: Math.max(...bodies.map((body) => body.top + body.height)) - top,
                        left,
                        top,
                        width: Math.max(...bodies.map((body) => body.left + body.width)) - left,
                    },
                    group: seatOf(meld, ".board-strip"),
                };
            }),
            stickerButton: [...board.querySelectorAll(".board-sticker-picker")].map(box),
            stripTiles: bySeat(board, ".board-strip .tile", ".board-strip"),
            switches,
            switchesForm: board.getAttribute("data-board-switches") ?? "",
            tileScale,
            tiles: tilesByArea,
            tilesClearOfPlates,
            timer: timer === null ? null : box(timer),
            timerDigits: timerDigits ? box(timerDigits) : null,
            toggle: toggle === null ? null : box(toggle),
            topStackBodies: [
                ...board.querySelectorAll(".board-strip--top .meld-tile-stacked .tile__body"),
            ].map(box),
            topStackTiles: [
                ...board.querySelectorAll(".board-strip--top .meld-tile-stacked .tile"),
            ].map(box),
            waitsRows: bySeat(board, ".board-waits", ".board-waits"),
            wrappedNames,
            zones: zones === null ? null : box(zones),
        };
    }, BOARD_TEXT);
}

/**
 * The text whose size has a floor, and the centre's pieces of text, which must not overlap one another. A nameplate
 * is table furniture: it keeps clear of the other plates and the centre, and anything else may stand over it.
 */
const BOARD_TEXT = {
    centerTextSelectors: [
        ".board-center__round",
        ".board-center__counts",
        ".board-center__riichi:not(.board-center__riichi--none)",
        ".board-center__score-line",
    ].join(", "),
    fontSelectors: [
        ".board-center__round",
        ".board-center__counts",
        ".board-center__score-line",
        ".board-center__hundreds",
        ".nameplate__name",
        ".board-callout",
    ].join(", "),
} as const;

function describeLocalTile(tiles: readonly Size[]): string {
    const [tile] = tiles;
    return tile ? `${tile.width.toFixed(1)}x${tile.height.toFixed(1)}` : "none";
}

/**
 * A plate is table furniture: anything may stand over it, so a plate counts against only the fixed places it is laid
 * out beside, the other plates and the centre.
 */
const PLATE_GROUP_PREFIX = "nameplate";
const PLATE_KEPT_CLEAR_OF: ReadonlySet<string> = new Set(["center"]);

export function isFurnitureOverlap(pair: string): boolean {
    const others = pair.split(" x ").filter((group) => !group.startsWith(PLATE_GROUP_PREFIX));
    return others.length === 1 && others.every((group) => !PLATE_KEPT_CLEAR_OF.has(group));
}

/** The seat whose strip a phone's calls and timer may stand over, its concealed backs, its melds and its Norths alike. */
export const DECISIONS_COVER_SEAT = "right";
export const DECISIONS_COVER_GROUPS: readonly string[] = [
    `${DECISIONS_COVER_SEAT}-hand`,
    `${DECISIONS_COVER_SEAT}-melds`,
    `${DECISIONS_COVER_SEAT}-norths`,
];

/** The right seat's strip's tiles a phone's decisions may cover (`DECISIONS_COVER_GROUPS`); none off a phone. */
export function rightStripTiles(board: BoardMeasure): readonly Box[] {
    if (board.family !== "phone") {
        return [];
    }
    return board.grouped
        .filter(({ group }) => DECISIONS_COVER_GROUPS.includes(group))
        .map(({ box }) => box);
}

/** The own river's tiles, which the decision controls stand over: no decision's source lies in them. */
export function ownRiverUnderDecisions(board: BoardMeasure): readonly Box[] {
    return board.riverTiles.filter((tile) => tile.group === "bottom").map((tile) => tile.box);
}

/** The racked Norths the decisions may stand over: the right seat's, and on a phone the own ones. */
export function racksUnderDecisions(board: BoardMeasure): readonly Box[] {
    const covered = new Set(
        [DECISIONS_COVER_SEAT, ...(board.family === "phone" ? ["bottom"] : [])].map(
            (seat) => `${seat}-norths`,
        ),
    );
    return board.racksNorths
        ? board.grouped.filter(({ group }) => covered.has(group)).map(({ box }) => box)
        : [];
}

/** The board's line in the page's summary: its box and content, the own tile, the decision's buttons, the least text. */
export function describeBoard(board: BoardMeasure): string {
    const fonts = Math.min(...board.fonts.map((font) => font.px));
    const scroll = `scroll ${describeSize(board.boardScroll)}`;
    const actions = board.actions.length === 0 ? "" : `, ${board.actions.length} button(s)`;
    return `board ${describeSize(board.boardClient)} ${scroll}, local tile ${describeLocalTile(board.localTileSizes)}${actions}, min text ${fonts}px`;
}

/** The boxes, in page coordinates, of the elements `selector` matches on the board, in document order. */
export function measureBoxes(page: Page, selector: string): Promise<readonly Box[]> {
    return page.evaluate((query) => {
        const board = document.querySelector(".game-board");
        return [...(board?.querySelectorAll(query) ?? [])].map((element) => {
            const rect = element.getBoundingClientRect();
            return {
                height: rect.height,
                left: rect.left + window.scrollX,
                top: rect.top + window.scrollY,
                width: rect.width,
            };
        });
    }, selector);
}
