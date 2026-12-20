import { type ClientTimeline, readReplayTimeline, timelineStates } from "@/entities/client";
import { type StepEvent, timelineStepEvents } from "@/entities/replay";
import { type TableState } from "@/entities/table";

const REPLAY_FILES = import.meta.glob("/src/fixtures/replays/*.msgpack", {
    eager: true,
    import: "default",
    query: "?inline",
});

export function replaysByName(
    files: Readonly<Record<string, unknown>>,
): ReadonlyMap<string, Uint8Array> {
    return new Map(
        Object.entries(files).map(([path, text]) => [
            path.slice(path.lastIndexOf("/") + 1, -".msgpack".length),
            Uint8Array.from(atob(String(text).split(",")[1]), (character) =>
                character.charCodeAt(0),
            ),
        ]),
    );
}

export const ENGINE_REPLAYS = replaysByName(REPLAY_FILES);

export function engineReplayBytes(name: string): Uint8Array {
    const text = ENGINE_REPLAYS.get(name);
    if (text === undefined) {
        throw new Error(`No engine replay named ${name}`);
    }
    return text;
}

/**
 * An engine replay read through the dispatcher: `events[i]` is entry i's step event, `tables[i + 1]` the table
 * after it.
 */
export interface EngineReplay {
    readonly timeline: ClientTimeline;
    readonly events: readonly StepEvent[];
    readonly tables: readonly TableState[];
}

export function loadEngineReplay(name: string): EngineReplay {
    return readEngineReplay(name, engineReplayBytes(name));
}

export function readEngineReplay(name: string, content: Uint8Array): EngineReplay {
    const read = readReplayTimeline(content, "archive");
    if (!read.ok) {
        throw new Error(`${name}: ${JSON.stringify(read.refusal)}`);
    }
    if (read.damage !== null) {
        throw new Error(`${name}: line ${read.damage.lineNumber}: ${read.damage.detail}`);
    }
    const { timeline } = read;
    return {
        events: timelineStepEvents(timeline),
        tables: timelineStates(timeline).map((state) => state.table),
        timeline,
    };
}
