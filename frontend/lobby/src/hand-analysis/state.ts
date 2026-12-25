import { type TileFace, isTileFace, plainFace } from "@ronin/shared/tile-faces";

import { isCount, isRecord } from "@/api";
import { FOUR_PLAYER, type GameMode, gameModeOfRoom } from "@/game-modes";

export const HAND_ANALYSIS_PATH = "/tools/analysis";
const HAND_ANALYSIS_API = "/api/hand-analysis";
const MODE_PARAM = "mode";

export interface ImprovingTile {
    readonly left: number;
    readonly tile: TileFace;
}

export interface Acceptance {
    readonly improving: readonly ImprovingTile[];
    readonly kinds: number;
    readonly secondStep: number | null;
    readonly tiles: number;
}

export interface DiscardEfficiency extends Acceptance {
    readonly discard: TileFace;
    readonly shanten: number;
}

interface DiscardsEfficiency {
    readonly kind: "discards";
    readonly discards: readonly DiscardEfficiency[];
    readonly shanten: number;
}

interface DrawsEfficiency extends Acceptance {
    readonly kind: "draws";
    readonly shanten: number;
}

export type HandEfficiency = DiscardsEfficiency | DrawsEfficiency;

export interface HandAnalysis {
    readonly all: HandEfficiency;
    readonly hand: readonly TileFace[];
    readonly regular: HandEfficiency;
}

export interface AnalysedHand {
    readonly discard: string | null;
    readonly mode: GameMode;
    readonly notation: string;
}

export type AnalysisOption = "alignment" | "onlyRegular" | "sorted";

export type Outcome =
    | { readonly kind: "loading" }
    | { readonly kind: "failed"; readonly error: string }
    | {
          readonly kind: "shown";
          readonly analysis: HandAnalysis;
          readonly yourDiscard: string | null;
      };

export interface HandAnalysisState {
    address: AnalysedHand;
    notation: string;
    options: Readonly<Record<AnalysisOption, boolean>>;
    outcome: Outcome;
    worseShown: boolean;
}

export interface ShantenGroups {
    readonly best: readonly DiscardEfficiency[];
    readonly worse: readonly DiscardEfficiency[];
}

export function cleanNotation(input: string): string {
    return input.replaceAll(/\s/gu, "");
}

export function addressedHand(url: URL): AnalysedHand {
    return {
        discard: url.searchParams.get("d"),
        mode: gameModeOfRoom(url.searchParams.get(MODE_PARAM) ?? undefined) ?? FOUR_PLAYER,
        notation: cleanNotation(url.searchParams.get("q") ?? ""),
    };
}

function handQuery({ mode, notation }: AnalysedHand): URLSearchParams {
    const query = new URLSearchParams([["q", notation]]);
    if (mode.roomMode !== undefined) {
        query.set(MODE_PARAM, mode.roomMode);
    }
    return query;
}

export function handAddress(hand: AnalysedHand): string {
    const query = handQuery(hand);
    if (hand.discard !== null) {
        query.set("d", hand.discard);
    }
    return `${HAND_ANALYSIS_PATH}?${query.toString()}`;
}

export function handAnalysisApiPath(hand: AnalysedHand): string {
    return `${HAND_ANALYSIS_API}?${handQuery(hand).toString()}`;
}

export function createHandAnalysisState(url: URL): HandAnalysisState {
    const address = addressedHand(url);
    return {
        address,
        notation: address.notation,
        options: { alignment: true, onlyRegular: false, sorted: false },
        outcome: { kind: "loading" },
        worseShown: false,
    };
}

function parseEvery<Item>(
    value: unknown,
    parse: (item: unknown) => Item | null,
): readonly Item[] | null {
    if (!Array.isArray(value)) {
        return null;
    }
    const items = value.map((item: unknown) => parse(item));
    return items.includes(null) ? null : items.filter((item) => item !== null);
}

function parseFace(value: unknown): TileFace | null {
    return isTileFace(value) ? value : null;
}

function parseShanten(value: unknown): number | null {
    return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function parseImproving(value: unknown): ImprovingTile | null {
    return isRecord(value) && isCount(value.left) && isTileFace(value.tile)
        ? { left: value.left, tile: value.tile }
        : null;
}

function parseAcceptance(value: Record<string, unknown>): Acceptance | null {
    const { kinds, second_step: secondStep = null, tiles } = value;
    const improving = parseEvery(value.improving, parseImproving);
    if (
        improving === null ||
        !isCount(kinds) ||
        !isCount(tiles) ||
        (secondStep !== null && !isCount(secondStep))
    ) {
        return null;
    }
    return { improving, kinds, secondStep, tiles };
}

function parseDiscard(value: unknown): DiscardEfficiency | null {
    if (!isRecord(value) || !isTileFace(value.discard)) {
        return null;
    }
    const acceptance = parseAcceptance(value);
    const shanten = parseShanten(value.shanten);
    return acceptance === null || shanten === null
        ? null
        : { ...acceptance, discard: value.discard, shanten };
}

function parseEfficiency(value: unknown): HandEfficiency | null {
    if (!isRecord(value)) {
        return null;
    }
    const shanten = parseShanten(value.shanten);
    if (shanten === null) {
        return null;
    }
    if ("discards" in value) {
        const discards = parseEvery(value.discards, parseDiscard);
        return discards === null ? null : { discards, kind: "discards", shanten };
    }
    const acceptance = parseAcceptance(value);
    return acceptance === null ? null : { ...acceptance, kind: "draws", shanten };
}

export function parseHandAnalysis(data: unknown): HandAnalysis | null {
    if (!isRecord(data)) {
        return null;
    }
    const all = parseEfficiency(data.all);
    const hand = parseEvery(data.hand, parseFace);
    const regular = parseEfficiency(data.regular);
    return all === null || hand === null || regular === null ? null : { all, hand, regular };
}

export function shownEfficiency(
    { all, regular }: HandAnalysis,
    { onlyRegular }: HandAnalysisState["options"],
): HandEfficiency {
    return onlyRegular ? regular : all;
}

export function shantenGroups(discards: readonly DiscardEfficiency[]): ShantenGroups {
    const bestShanten = Math.min(...discards.map((row) => row.shanten));
    return {
        best: discards.filter((row) => row.shanten === bestShanten),
        worse: discards.filter((row) => row.shanten !== bestShanten),
    };
}

export function isYourDiscard(discard: TileFace, yourDiscard: string | null): boolean {
    return isTileFace(yourDiscard) && plainFace(discard) === plainFace(yourDiscard);
}

export function marksWorseDiscard({ options, outcome }: HandAnalysisState): boolean {
    if (outcome.kind !== "shown") {
        return false;
    }
    const efficiency = shownEfficiency(outcome.analysis, options);
    return (
        efficiency.kind === "discards" &&
        shantenGroups(efficiency.discards).worse.some(({ discard }) =>
            isYourDiscard(discard, outcome.yourDiscard),
        )
    );
}
