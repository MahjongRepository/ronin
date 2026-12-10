import { sameKind } from "@/entities/analysis/model/hand-edits";
import { type DiscardEfficiency, type HandEfficiency } from "@/shared/api";

export interface ShantenGroups {
    readonly best: readonly DiscardEfficiency[];
    readonly worse: readonly DiscardEfficiency[];
}

export function shantenGroups(discards: readonly DiscardEfficiency[]): ShantenGroups {
    const bestShanten = Math.min(...discards.map((row) => row.shanten));
    return {
        best: discards.filter((row) => row.shanten === bestShanten),
        worse: discards.filter((row) => row.shanten !== bestShanten),
    };
}

export function holdsDrawnTile(hand: readonly unknown[]): boolean {
    return hand.length % 3 === 2;
}

export function marksWorseRow(mode: HandEfficiency, yourDiscard: string | null): boolean {
    return (
        yourDiscard !== null &&
        mode.kind === "discards" &&
        shantenGroups(mode.discards).worse.some((row) => sameKind(row.discard, yourDiscard))
    );
}
