import { assert } from "vitest";

import { engineReplayBytes } from "#tests/fixtures/replays";
import { DEFAULT_INPUT_SETTING } from "@/entities/client";
import {
    DEFAULT_REPLAY_PREFS,
    type LoadedReplayScreen,
    type ReplayPageEffect,
    type ReplayPageInput,
    type ReplayPrefs,
    type ReplayScreen,
    roundPosition,
    stepReplayPage,
} from "@/entities/replay";

export const LOADING: ReplayScreen = { kind: "loading", waiting: false };

interface OpenOptions {
    readonly autoplay?: boolean;
    readonly prefs?: ReplayPrefs;
    readonly soundOn?: boolean;
    readonly animationsOn?: boolean;
}

export function opened(name: string, search = "", options: OpenOptions = {}): LoadedReplayScreen {
    return openedReplay(engineReplayBytes(name), search, options);
}

export function openedReplay(
    content: Uint8Array,
    search = "",
    {
        animationsOn = true,
        autoplay = false,
        prefs = DEFAULT_REPLAY_PREFS,
        soundOn = false,
    }: OpenOptions = {},
): LoadedReplayScreen {
    const { screen } = stepReplayPage(LOADING, {
        at: 0,
        fetched: { content, ok: true },
        kind: "fetched",
        opening: {
            animationsOn,
            autoplay,
            input: DEFAULT_INPUT_SETTING,
            keepAutoWin: false,
            prefs,
            roundListOpen: false,
            search,
            soundOn,
            stickersOn: true,
        },
    });
    assert(screen.kind === "loaded");
    return screen;
}

export function step(
    screen: ReplayScreen,
    input: ReplayPageInput,
    at = 0,
): ReturnType<typeof stepReplayPage> {
    return stepReplayPage(screen, { ...input, at });
}

export function loaded(screen: ReplayScreen): LoadedReplayScreen {
    assert(screen.kind === "loaded");
    return screen;
}

/** The screen's position as the address names it, with the result's page. */
export function where(screen: ReplayScreen): {
    readonly page: number;
    readonly round: number;
    readonly step: number;
} {
    const { replay, view } = loaded(screen);
    const { round, step: at } = roundPosition(replay.navigation, view.cursor);
    return { page: view.cursor.page, round, step: at };
}

/** Step each input in turn at its time, returning every screen and all the effects asked. */
export function script(
    start: ReplayScreen,
    inputs: readonly (readonly [ReplayPageInput, number])[],
): {
    readonly screens: readonly ReplayScreen[];
    readonly effects: readonly ReplayPageEffect[];
} {
    const screens: ReplayScreen[] = [];
    const effects: ReplayPageEffect[] = [];
    let current = start;
    for (const [input, at] of inputs) {
        const next = step(current, input, at);
        screens.push(next.screen);
        effects.push(...next.effects);
        current = next.screen;
    }
    return { effects, screens };
}

export const WRITE_ADDRESS = { kind: "write_address" };
