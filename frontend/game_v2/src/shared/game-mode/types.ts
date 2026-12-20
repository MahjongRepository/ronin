export type ScreenSlot = "bottom" | "right" | "top" | "left";

export interface GameMode {
    readonly id: "four_player" | "sanma";
    readonly seatCount: number;
    readonly placeCount: number;
    readonly screenSlotsByTurnDistance: readonly ScreenSlot[];
    readonly tileKinds: readonly number[];
    readonly doraKindByIndicatorKind: readonly number[];
    readonly honbaPoints: number;
    readonly riichiStickPoints: number;
    readonly storedGameTypes: readonly string[];
    readonly isExportableForReview: boolean;
}
