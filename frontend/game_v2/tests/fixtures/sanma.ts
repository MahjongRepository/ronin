import { type EngineReplay, readEngineReplay, replaysByName } from "#tests/fixtures/replays";
import { type GeneratedScenario, loadScenarioFrom } from "#tests/fixtures/seat-transcripts";
import { type LiveClient, scenarioCheckpoint } from "@/entities/client";
import { SANMA_SEAT_TRANSCRIPTS } from "@/fixtures/seat-transcripts-sanma";

const SANMA_REPLAYS = replaysByName(
    import.meta.glob("/src/fixtures/replays-sanma/*.msgpack", {
        eager: true,
        import: "default",
        query: "?inline",
    }),
);

export const SANMA_SCENARIO_NAMES: readonly string[] = [...SANMA_SEAT_TRANSCRIPTS.keys()];
export const SANMA_REPLAY_NAMES: readonly string[] = [...SANMA_REPLAYS.keys()];

export function loadSanmaScenario(name: string): GeneratedScenario {
    return loadScenarioFrom(SANMA_SEAT_TRANSCRIPTS, name);
}

export function sanmaReplayBytes(name: string): Uint8Array {
    const content = SANMA_REPLAYS.get(name);
    if (content === undefined) {
        throw new Error(`No sanma replay named ${name}`);
    }
    return content;
}

export function loadSanmaReplay(name: string): EngineReplay {
    return readEngineReplay(name, sanmaReplayBytes(name));
}

export function sanmaCheckpoint(name: string, label: string): LiveClient {
    return scenarioCheckpoint(loadSanmaScenario(name).scenario, label);
}
