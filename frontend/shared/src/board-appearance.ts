import { localStore } from "./local-store";
import { applyTileLabels, restoreTileLabels } from "./tile-labels";

export type BoardAppearanceSetting =
    | "compassDora"
    | "kitaByPlate"
    | "tileLabels"
    | "unevenDiscards";

export const COMPASS_DORA_KEY = "ronin.v2.compass-dora";
const compassDoraStore = localStore(COMPASS_DORA_KEY, (stored) => stored !== false, true);

export const KITA_BY_PLATE_KEY = "ronin.v2.kita-by-plate";
const kitaByPlateStore = localStore(KITA_BY_PLATE_KEY, (stored) => stored !== false, true);

export const UNEVEN_DISCARDS_KEY = "ronin.v2.uneven-discards";
const unevenDiscardsStore = localStore(UNEVEN_DISCARDS_KEY, (stored) => stored === true, false);

export function pageCompassDora(): boolean {
    return document.documentElement.hasAttribute("data-compass-dora");
}

export function pageKitaByPlate(): boolean {
    return document.documentElement.hasAttribute("data-kita-by-plate");
}

export function pageUnevenDiscards(): boolean {
    return document.documentElement.hasAttribute("data-uneven-discards");
}

export function applyBoardAppearance(setting: BoardAppearanceSetting, on: boolean): void {
    switch (setting) {
        case "tileLabels": {
            applyTileLabels(on);
            return;
        }
        case "kitaByPlate": {
            document.documentElement.toggleAttribute("data-kita-by-plate", on);
            kitaByPlateStore.save(on);
            return;
        }
        case "compassDora": {
            document.documentElement.toggleAttribute("data-compass-dora", on);
            compassDoraStore.save(on);
            return;
        }
        case "unevenDiscards": {
            document.documentElement.toggleAttribute("data-uneven-discards", on);
            unevenDiscardsStore.save(on);
            return;
        }
        default: {
            setting satisfies never;
        }
    }
}

export function restoreBoardAppearance(): void {
    restoreTileLabels();
    document.documentElement.toggleAttribute("data-compass-dora", compassDoraStore.load());
    document.documentElement.toggleAttribute("data-kita-by-plate", kitaByPlateStore.load());
    document.documentElement.toggleAttribute("data-uneven-discards", unevenDiscardsStore.load());
}
