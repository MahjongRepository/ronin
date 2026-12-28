import { type SoundOutput, type SoundSource, createSoundPlayer } from "@ronin/shared/sound-player";
import { describe, expect, it, onTestFinished, vi } from "vitest";

interface Pending {
    readonly resolve: () => void;
    readonly reject: (error: Error) => void;
}

function fakeOutput(): {
    readonly output: SoundOutput<string>;
    readonly loads: Pending[];
    readonly readies: Pending[];
    readonly started: (readonly [string, number])[];
    readonly endings: Pending[];
} {
    const endings: Pending[] = [];
    const loads: Pending[] = [];
    const readies: Pending[] = [];
    const started: (readonly [string, number])[] = [];
    const output: SoundOutput<string> = {
        load: (source) => {
            if (source.kind !== "file") {
                throw new Error("Expected a file");
            }
            return new Promise((resolve, reject) => {
                loads.push({ reject, resolve: () => resolve(`clip:${source.url}`) });
            });
        },
        start: (clip, volume) => {
            started.push([clip, volume]);
            return new Promise((resolve, reject) => {
                endings.push({ reject, resolve });
            });
        },
        whenReady: async (play) => {
            await new Promise<void>((resolve, reject) => {
                readies.push({ reject, resolve });
            });
            await play();
        },
    };
    return { endings, loads, output, readies, started };
}

async function settle(act: () => void): Promise<void> {
    act();
    await new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

function silenceConsoleError(): ReturnType<typeof vi.spyOn> {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    onTestFinished(() => consoleError.mockRestore());
    return consoleError;
}

const RON = { ron: { kind: "file", url: "/ron.wav", volume: 0.2 } } satisfies Record<
    string,
    SoundSource
>;

describe("createSoundPlayer", () => {
    it("starts every play of a loaded sound at its volume under the player's gain as it plays, skips one still loading or blocked before the first gesture, and reports any other failure", async () => {
        const consoleError = silenceConsoleError();
        const readyFailure = new DOMException("x", "AbortError");
        const { loads, output, readies, started } = fakeOutput();
        let gain = 1;
        const player = createSoundPlayer(RON, output, { gain: () => gain, now: () => 0 });

        player.play("ron");
        await settle(() => loads[0]?.resolve());
        await settle(() => {
            for (let play = 0; play < 3; play += 1) {
                player.play("ron");
            }
        });
        gain = 0.5;
        await settle(() => {
            readies[0]?.reject(new DOMException("no gesture", "NotAllowedError"));
            readies[1]?.reject(readyFailure);
            readies[2]?.resolve();
        });

        expect(started).toEqual([["clip:/ron.wav", 0.1]]);
        expect(consoleError).toHaveBeenCalledExactlyOnceWith(
            'The sound "ron" failed to play:',
            readyFailure,
        );
    });

    it("loads a sound whose load failed again at its next play, and starts it once that load succeeds", async () => {
        const consoleError = silenceConsoleError();
        const loadFailure = new Error("503");
        const { loads, output, readies, started } = fakeOutput();
        const player = createSoundPlayer(RON, output, { gain: () => 1, now: () => 0 });

        await settle(() => loads[0]?.reject(loadFailure));
        player.play("ron");
        await settle(() => loads[1]?.resolve());
        player.play("ron");
        await settle(() => readies[0]?.resolve());

        expect(loads).toHaveLength(2);
        expect(started).toEqual([["clip:/ron.wav", 0.2]]);
        expect(consoleError).toHaveBeenCalledExactlyOnceWith(
            'The sound "ron" failed to load:',
            loadFailure,
        );
    });

    it("drops a play its output became ready for more than half a second after it was asked, so a resumed output plays no backlog", async () => {
        let now = 0;
        const { loads, output, readies, started } = fakeOutput();
        const player = createSoundPlayer(RON, output, { gain: () => 1, now: () => now });
        await settle(() => loads[0]?.resolve());

        player.play("ron");
        now = 400;
        player.play("ron");
        now = 800;
        await settle(() => {
            for (const ready of readies) {
                ready.resolve();
            }
        });

        expect(started).toEqual([["clip:/ron.wav", 0.2]]);
    });

    it("settles a play once its sound has played out, and a skipped one at once, so a caller can wait for the end", async () => {
        const { endings, loads, output, readies } = fakeOutput();
        const player = createSoundPlayer(RON, output, { gain: () => 1, now: () => 0 });
        const settled: string[] = [];

        await settle(() => void player.play("ron").then(() => settled.push("while loading")));
        await settle(() => loads[0]?.resolve());
        await settle(() => void player.play("ron").then(() => settled.push("played")));
        await settle(() => readies[0]?.resolve());
        expect(settled).toEqual(["while loading"]);
        await settle(() => endings[0]?.resolve());

        expect(settled).toEqual(["while loading", "played"]);
    });
});
