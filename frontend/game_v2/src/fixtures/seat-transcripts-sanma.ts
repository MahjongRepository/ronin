const TRANSCRIPT_FILES: Record<string, unknown> = import.meta.glob(
    "./seat-scenarios-sanma/*.json",
    { eager: true, import: "default" },
);

export const SANMA_SEAT_TRANSCRIPTS: ReadonlyMap<string, unknown> = new Map(
    Object.entries(TRANSCRIPT_FILES).map(([path, raw]) => [
        path.slice("./seat-scenarios-sanma/".length, -".json".length),
        raw,
    ]),
);
