import { z } from "zod/mini";

import { type GameMode, setQueryGameMode } from "@/shared/game-mode";

type Digit = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";
type HonorRank = "1" | "2" | "3" | "4" | "5" | "6" | "7";
export type AnalysisFace = `${Digit}${"m" | "p" | "s"}` | `${HonorRank}z`;

const FACE_PATTERN = /^(?:\d[mps]|[1-7]z)$/u;
const HAND_ANALYSIS_URL = "/api/hand-analysis";

const faceSchema = z.custom<AnalysisFace>(
    (value) => typeof value === "string" && FACE_PATTERN.test(value),
);

const improvingSchema = z.object({
    left: z.int(),
    tile: faceSchema,
});

const acceptanceFields = {
    improving: z.array(improvingSchema),
    kinds: z.int(),
    second_step: z.optional(z.int()),
    tiles: z.int(),
};

const discardSchema = z.object({
    discard: faceSchema,
    shanten: z.int(),
    ...acceptanceFields,
});

const discardsEfficiencySchema = z.pipe(
    z.object({ discards: z.array(discardSchema), shanten: z.int() }),
    z.transform((mode) => ({ ...mode, kind: "discards" as const })),
);

const drawsEfficiencySchema = z.pipe(
    z.object({ shanten: z.int(), ...acceptanceFields }),
    z.transform((mode) => ({ ...mode, kind: "draws" as const })),
);

const efficiencySchema = z.union([discardsEfficiencySchema, drawsEfficiencySchema]);

const handAnalysisSchema = z.object({
    all: efficiencySchema,
    hand: z.array(faceSchema),
    regular: efficiencySchema,
});

const errorSchema = z.object({ error: z.string() });

export type HandAnalysis = z.infer<typeof handAnalysisSchema>;
export type HandEfficiency = z.infer<typeof efficiencySchema>;
export type DiscardEfficiency = z.infer<typeof discardSchema>;
export type ImprovingTile = z.infer<typeof improvingSchema>;

export type HandAnalysisFetch =
    | { readonly ok: true; readonly analysis: HandAnalysis }
    | { readonly ok: false; readonly status: number; readonly error: string | null };

export interface HandToAnalyse {
    readonly notation: string;
    readonly mode: GameMode;
}

export type LoadHandAnalysis = (
    hand: HandToAnalyse,
    signal: AbortSignal,
) => Promise<HandAnalysisFetch>;

async function errorCodeOf(response: Response): Promise<string | null> {
    const body: unknown = await response.json().catch(() => null);
    const parsed = errorSchema.safeParse(body);
    return parsed.success ? parsed.data.error : null;
}

export async function fetchHandAnalysis(
    { mode, notation }: HandToAnalyse,
    signal: AbortSignal,
): Promise<HandAnalysisFetch> {
    const params = new URLSearchParams([["q", notation]]);
    setQueryGameMode(params, mode);
    const response = await fetch(`${HAND_ANALYSIS_URL}?${params.toString()}`, {
        headers: { Accept: "application/json" },
        signal,
    });
    if (!response.ok) {
        return { error: await errorCodeOf(response), ok: false, status: response.status };
    }
    const parsed = handAnalysisSchema.safeParse(await response.json());
    if (!parsed.success) {
        console.warn("The hand analysis answer is malformed:", parsed.error);
        return { error: null, ok: false, status: response.status };
    }
    return { analysis: parsed.data, ok: true };
}
