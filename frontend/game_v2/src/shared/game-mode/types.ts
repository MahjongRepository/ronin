import { type MessageKey } from "@/shared/i18n";

export const GAME_LENGTHS = ["hanchan", "tonpusen"] as const;

export type GameLength = (typeof GAME_LENGTHS)[number];

export interface GameMode {
    readonly id: "four_player" | "sanma";
    readonly nameKey: MessageKey | null;
    readonly seatCount: number;
    readonly placeCount: number;
    readonly setsNorthsAside: boolean;
    readonly tileKinds: readonly number[];
    readonly doraKindByIndicatorKind: readonly number[];
    readonly honbaPoints: number;
    readonly storedGameTypes: Readonly<Partial<Record<GameLength, string>>>;
    readonly isExportableForReview: boolean;
}
