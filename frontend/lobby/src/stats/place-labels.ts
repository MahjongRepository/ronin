import { type GameMode } from "@/game-modes";
import { type MessageKey } from "@/i18n";

const PLACE_LABELS: readonly MessageKey[] = [
    "stats.place.first",
    "stats.place.second",
    "stats.place.third",
    "stats.place.fourth",
];

export function placeLabels(mode: GameMode): readonly MessageKey[] {
    return PLACE_LABELS.slice(0, mode.seatCount);
}
