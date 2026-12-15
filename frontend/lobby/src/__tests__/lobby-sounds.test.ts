import { SOUND_SETTING_KEY } from "@ronin/shared/sound-setting";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { afterGameStartSound, playChatSound, startLobbySounds } from "@/lobby-sounds";

const played: string[] = [];
const endings: (() => void)[] = [];

vi.mock("@ronin/shared/web-audio", () => ({
    webAudioOutput: () => ({ unlock: () => Promise.resolve(false) }),
}));

vi.mock("@ronin/shared/sound-player", () => ({
    createSoundPlayer: () => ({
        play: (cue: string) => {
            played.push(cue);
            return new Promise<void>((resolve) => {
                endings.push(resolve);
            });
        },
    }),
}));

function awayFromPage(): void {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
}

async function flush(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

beforeAll(() => {
    vi.stubGlobal("OfflineAudioContext", vi.fn());
    startLobbySounds();
});

afterEach(() => {
    played.length = 0;
    endings.length = 0;
    localStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("playChatSound", () => {
    it("plays while the user is on the page too, and not at all with sound off", () => {
        vi.spyOn(document, "hasFocus").mockReturnValue(true);
        playChatSound();
        localStorage.setItem(SOUND_SETTING_KEY, JSON.stringify({ sound_on: false }));
        playChatSound();

        expect(played).toEqual(["chatMessage"]);
    });
});

describe("afterGameStartSound", () => {
    it("goes on at once, silent, while the user is on the page or has sound off", () => {
        const next = vi.fn();
        vi.spyOn(document, "hasFocus").mockReturnValue(true);
        afterGameStartSound(next);

        awayFromPage();
        localStorage.setItem(SOUND_SETTING_KEY, JSON.stringify({ sound_on: false }));
        afterGameStartSound(next);

        expect([next.mock.calls.length, played]).toEqual([2, []]);
    });

    it("waits for the sound to play out while the user is away, so leaving the page does not cut it off", async () => {
        const next = vi.fn();
        awayFromPage();

        afterGameStartSound(next);
        await flush();
        const beforeEnd = next.mock.calls.length;
        endings[0]?.();
        await flush();

        expect([played, beforeEnd, next.mock.calls.length]).toEqual([["gameStart"], 0, 1]);
    });

    it("goes on after a second and a half when the sound never reports its end", async () => {
        vi.useFakeTimers();
        const next = vi.fn();
        awayFromPage();

        afterGameStartSound(next);
        await vi.advanceTimersByTimeAsync(1499);
        const beforeLimit = next.mock.calls.length;
        await vi.advanceTimersByTimeAsync(1);

        expect([beforeLimit, next.mock.calls.length]).toEqual([0, 1]);
    });
});
