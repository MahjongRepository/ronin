import { type MotionRect, type MotionTile } from "@/entities/table/lib/board-motion";
import { SEAT_POSITIONS, SEAT_TURNS, type SeatPosition } from "@/entities/table/model/board-types";
import { DRAWN_SLOT_CLASS, type SeatTurn } from "@/entities/tile";

export interface TilePose {
    readonly width: number;
    readonly height: number;
    readonly angle: number;
    readonly standing: number;
    readonly lying: number;
}

/** How much larger the screen shows a tile than it is laid, across and down the screen. */
export interface TileScales {
    readonly across: number;
    readonly down: number;
}

export type TileSite = Pick<MotionTile, "concealed" | "key" | "region" | "seat"> & {
    readonly element: HTMLElement;
};

export interface TileSnapshot extends MotionTile {
    readonly frameTurn: SeatTurn;
    readonly pose: TilePose;
    readonly scales: TileScales;
    readonly element: HTMLElement;
    readonly back: HTMLElement | null;
}

const TILE_STYLE = ["filter", "outline", "outline-offset", "color", "font-size", "box-sizing"];

function isSideways(tile: HTMLElement): boolean {
    return tile.parentElement?.matches(".meld-tile-sideways, .discard-tile-riichi") === true;
}

function standingOf(tile: Element): number {
    return tile.classList.contains("tile--standing") ? 1 : 0;
}

function screenDownShare(tile: HTMLElement, seat: SeatPosition): number {
    const name = SEAT_TURNS[seat] % 180 === 0 ? "--slot-down-share" : "--slot-across-share";
    const share = Number.parseFloat(tile.style.getPropertyValue(name));
    return Number.isFinite(share) ? share : 1;
}

function capturePose(tile: HTMLElement, rect: MotionRect, seat: SeatPosition): TilePose {
    const angle = SEAT_TURNS[seat] + (isSideways(tile) ? 90 : 0);
    const lying = tile.closest(".board-local .meld") !== null;
    const unsquashedHeight = rect.height / screenDownShare(tile, seat);
    return {
        angle,
        height: angle % 180 === 0 ? unsquashedHeight : rect.width,
        lying: lying ? 1 : 0,
        standing: standingOf(tile),
        width: angle % 180 === 0 ? rect.width : unsquashedHeight,
    };
}

function copyFace(tile: HTMLElement): HTMLElement {
    const face = tile.cloneNode(true);
    if (!(face instanceof HTMLElement)) {
        throw new Error("A board tile must be an HTML element");
    }
    const style = getComputedStyle(tile);
    for (const name of TILE_STYLE) {
        face.style.setProperty(name, style.getPropertyValue(name));
    }
    face.style.visibility = "visible";
    return face;
}

export function flightImage({ element, pose }: TileSnapshot): HTMLElement {
    const image = createImage(element, pose);
    image.append(copyFace(element));
    return image;
}

function imageClasses(tile: HTMLElement): readonly string[] {
    const tsumogiri = tile.parentElement?.dataset.tsumogiri === "true";
    return ["board-motion__tile", ...(tsumogiri ? ["board-motion__tile--tsumogiri"] : [])];
}

function createImage(tile: HTMLElement, pose: TilePose): HTMLElement {
    const image = document.createElement("span");
    image.classList.add(...imageClasses(tile));
    image.style.setProperty("--motion-width", `${pose.width}px`);
    image.style.setProperty("--motion-height", `${pose.height}px`);
    image.style.setProperty("--motion-angle", `${pose.angle}deg`);
    return image;
}

function frameTurnOf({ region, seat }: TileLocation): SeatTurn {
    const turn = SEAT_TURNS[seat];
    return region === "discards" && turn % 180 !== 0 ? 0 : turn;
}

function measureScales(tile: HTMLElement, rect: MotionRect, frameTurn: SeatTurn): TileScales {
    const style = getComputedStyle(tile);
    const [width, height] = [style.width, style.height].map((length) => Number.parseFloat(length));
    const upright = frameTurn % 180 === 0;
    const [drawnWidth, drawnHeight] = upright
        ? [rect.width, rect.height]
        : [rect.height, rect.width];
    const across = width !== undefined && width > 0 && drawnWidth > 0 ? drawnWidth / width : 1;
    const down =
        height !== undefined && height > 0 && drawnHeight > 0 ? drawnHeight / height : across;
    return upright ? { across, down } : { across: down, down: across };
}

function measureOnGrid(slot: HTMLElement, tile: HTMLElement): MotionRect {
    slot.style.setProperty("translate", "none", "important");
    const rect = tile.getBoundingClientRect();
    slot.style.removeProperty("translate");
    return rect;
}

type TilePlace = Pick<TileSnapshot, "latest" | "painted" | "rect">;

function measurePlace(slot: HTMLElement, tile: HTMLElement): TilePlace {
    const latest = slot.classList.contains("discard-tile--last");
    const rect = latest ? measureOnGrid(slot, tile) : tile.getBoundingClientRect();
    const painted = latest ? tile.getBoundingClientRect() : rect;
    return { latest, painted, rect };
}

type TileLocation = Pick<MotionTile, "seat" | "region" | "index">;

function isHiddenHandTile(tile: HTMLElement, { region }: TileLocation): boolean {
    return region === "hand" && tile.classList.contains("tile-back");
}

function nameTile(
    element: HTMLElement,
    tile: HTMLElement,
    location: TileLocation,
): Pick<MotionTile, "drawn" | "id" | "key"> {
    const id = isHiddenHandTile(tile, location) ? "" : (element.dataset.tileId ?? "");
    const drawn = element.classList.contains(DRAWN_SLOT_CLASS);
    const slot = drawn ? "drawn" : `slot-${location.index}`;
    return { drawn, id, key: `${location.seat}-${location.region}-${id === "" ? slot : id}` };
}

function locateTile(element: HTMLElement, location: TileLocation): TileSite[] {
    const tile = element.querySelector<HTMLElement>(":scope > .tile");
    return tile === null
        ? []
        : [
              {
                  concealed: tile.classList.contains("tile-back"),
                  element: tile,
                  key: nameTile(element, tile, location).key,
                  region: location.region,
                  seat: location.seat,
              },
          ];
}

function captureTile(
    element: HTMLElement,
    location: TileLocation,
    withBacks: boolean,
): TileSnapshot[] {
    const tile = element.querySelector<HTMLElement>(":scope > .tile");
    if (tile === null) {
        return [];
    }
    const { drawn, id, key } = nameTile(element, tile, location);
    const place = measurePlace(element, tile);
    const pose = capturePose(tile, place.rect, location.seat);
    const frameTurn = frameTurnOf(location);
    const concealed = tile.classList.contains("tile-back");
    return [
        {
            ...location,
            back: withBacks && concealed && location.region === "hand" ? copyFace(tile) : null,
            concealed,
            drawn,
            element: tile,
            frameTurn,
            id,
            key,
            ...place,
            pose,
            scales: measureScales(tile, place.rect, frameTurn),
            tsumogiri: element.dataset.tsumogiri === "true",
        },
    ];
}

type TileReader<Tile> = (element: HTMLElement, location: TileLocation) => readonly Tile[];

function readSeat<Tile>(board: HTMLElement, seat: SeatPosition, read: TileReader<Tile>): Tile[] {
    return (["hand", "discards", "melds", "norths"] as const).flatMap((region) => {
        const area = board.querySelector(`[data-area="${seat}-${region}"]`);
        if (area === null) {
            return [];
        }
        return [...area.querySelectorAll<HTMLElement>("[data-tile-id]")].flatMap((element, index) =>
            read(element, { index, region, seat }),
        );
    });
}

function readBoard<Tile>(board: HTMLElement, read: TileReader<Tile>): readonly Tile[] {
    const tiles = SEAT_POSITIONS.flatMap((seat) => readSeat(board, seat, read));
    const dora = [...board.querySelectorAll<HTMLElement>(".board-dora__tile")].flatMap(
        (element, index) => read(element, { index, region: "dora", seat: "bottom" }),
    );
    return [...tiles, ...dora];
}

function capture(board: HTMLElement, withBacks: boolean): readonly TileSnapshot[] {
    return readBoard(board, (element, location) => captureTile(element, location, withBacks));
}

export function locateTiles(board: HTMLElement): readonly TileSite[] {
    return readBoard(board, locateTile);
}

export function snapshotTiles(board: HTMLElement): readonly TileSnapshot[] {
    return capture(board, true);
}

export function snapshotPlaces(board: HTMLElement): readonly TileSnapshot[] {
    return capture(board, false);
}
