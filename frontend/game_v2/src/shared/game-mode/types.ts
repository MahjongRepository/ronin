import { type MessageKey } from "@/shared/i18n";

export type ScreenSlot = "bottom" | "right" | "top" | "left";

export interface GameMode {
    readonly id: "four_player" | "sanma";
    readonly nameKey: MessageKey | null;
    readonly seatCount: number;
    readonly placeCount: number;
    readonly screenSlotsByTurnDistance: readonly ScreenSlot[];
    readonly setsNorthsAside: boolean;
    readonly tileKinds: readonly number[];
    readonly doraKindByIndicatorKind: readonly number[];
    readonly honbaPoints: number;
    readonly riichiStickPoints: number;
    readonly storedGameTypes: readonly string[];
    readonly isExportableForReview: boolean;
}
