import { afterEach, describe, expect, it, vi } from "vitest";

import { type ManualClock } from "#tests/fixtures/clock";
import { resetPageLanguage } from "#tests/fixtures/language";
import { encodeReplayLines } from "#tests/fixtures/replay-records";
import {
    type MountedReplay,
    button,
    drawnLinks,
    loaderKept,
    mountLoadedReplay,
    mountReplay,
    mounts,
    pointer,
    position,
    pressKey,
    rootOf,
    runTimers,
    settle,
    textOf,
} from "#tests/fixtures/replay-view";
import { engineReplayBytes } from "#tests/fixtures/replays";
import { HOLD_DELAY_MS, HOLD_REPEAT_MS } from "@/entities/replay";
import { REPLAY_VERSION, WIRE_KEY } from "@/shared/protocol";
import { REPLAY_URL_WRITE_INTERVAL_MS } from "@/views/replay";

/** Answer 404 to each load, moving the clock to each retry's time after it, and to the last load. */
async function answerNotFound(
    answer: MountedReplay["answer"],
    clock: ManualClock,
    retries: readonly number[],
): Promise<void> {
    await answer({ ok: false, status: 404 });
    for (const at of retries) {
        clock.advanceTo(at);
        await answer({ ok: false, status: 404 });
    }
}

afterEach(() => {
    vi.restoreAllMocks();
    resetPageLanguage();
    for (const mounted of mounts.splice(0)) {
        mounted.dispose();
    }
    document.body.innerHTML = "";
});

describe("mountReplayView - address", () => {
    it("opens where the address says and keeps it on the position shown, at most once per interval", async () => {
        const { clock, host, written } = await mountLoadedReplay(
            "double_ron_on_honba",
            "?round=2&step=3",
        );
        expect(position(host)).toMatch(/^East 2, 2 honba Step 4 of /);
        expect(written).toEqual(["?round=2&step=3&seat=1"]);

        button(host, ".replay-controls__move--next").click();
        button(host, ".replay-controls__move--next").click();
        expect(written).toHaveLength(1);

        clock.advanceTo(REPLAY_URL_WRITE_INTERVAL_MS);
        expect(written.at(-1)).toBe("?round=2&step=5&seat=1");
    });

    it("writes a waiting address as the page hides, and drops it on dispose", async () => {
        const hidden = await mountLoadedReplay();
        button(hidden.host, ".replay-controls__move--next").click();
        hidden.hidePage();
        expect(hidden.written.at(-1)).toBe("?seat=0&round=0&step=1");

        const disposed = await mountLoadedReplay();
        button(disposed.host, ".replay-controls__move--next").click();
        disposed.dispose();
        disposed.clock.advanceTo(10_000);
        expect(disposed.written).toEqual(["?seat=0&round=0&step=0"]);
    });
});

describe("mountReplayView - loading", () => {
    it("waits for a replay not saved yet and shows it once it is", async () => {
        const { answer, clock, host } = mountReplay();
        expect(textOf(host, "[role=status]")).toBe("Loading the replay…");
        expect(loaderKept(host)).toBe(true);

        await answer({ ok: false, status: 404 });
        expect(textOf(host, "[role=status]")).toBe("Waiting for the replay to be saved…");
        expect(loaderKept(host)).toBe(true);

        clock.advanceTo(500);
        await answer({ content: engineReplayBytes("riichi"), ok: true });

        expect(position(host)).toBe("East 1 Step 1 of 28");
        expect(loaderKept(host)).toBe(false);
    });

    it("says the replay was not found once its retries are spent, with a way to try again and back", async () => {
        const { answer, clock, host, signals } = mountReplay();
        await answerNotFound(answer, clock, [500, 1500, 3500]);

        expect(textOf(host, ".replay-state__title")).toBe("Replay not found");
        expect(
            [...host.querySelectorAll(".replay-state__links a")].map((link) =>
                link.getAttribute("href"),
            ),
        ).toEqual(["/games", "/"]);
        expect(loaderKept(host)).toBe(false);

        button(host, ".replay-state__links button").click();
        expect(signals).toHaveLength(5);
        expect(loaderKept(host)).toBe(true);
    });

    it("refuses a replay of another version or an undecodable one without offering to try again, its cause on the console alone", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { answer, host } = mountReplay();
        await answer({
            content: encodeReplayLines(
                [
                    JSON.stringify({ [WIRE_KEY.REPLAY_VERSION]: "0.1" }),
                    JSON.stringify({ [WIRE_KEY.EVENT_TYPE]: 8 }),
                ].join("\n"),
            ),
            ok: true,
        });
        const undecodable = mountReplay();
        await undecodable.answer({ content: new Uint8Array([129, 161, 49, 1]), ok: true });

        expect(textOf(host, ".replay-state__title")).toBe("This replay cannot be shown");
        expect(host.querySelector(".page-rotate")).not.toBeNull();
        expect(textOf(host, ".replay-state__detail")).toBe(
            'It was recorded in format "0.1", which this page cannot read.',
        );
        expect(host.querySelector(".replay-state__links button")).toBeNull();
        expect(textOf(undecodable.host, ".replay-state")).toBe(
            "This replay cannot be shown Record 1 could not be read. Game history Lobby",
        );
        expect(logged).toHaveBeenCalledWith(
            "The replay could not be read:",
            new Error("Unknown replay metadata key: 1"),
        );
    });

    it("says a replay holding no deal holds no round, and which line broke it off", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const empty = mountReplay();
        await empty.answer({
            content: encodeReplayLines(
                JSON.stringify({ [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION }),
            ),
            ok: true,
        });
        const damaged = mountReplay();
        await damaged.answer({
            content: encodeReplayLines(
                [JSON.stringify({ [WIRE_KEY.REPLAY_VERSION]: REPLAY_VERSION }), "not json"].join(
                    "\n",
                ),
            ),
            ok: true,
        });

        expect(textOf(empty.host, ".replay-state__title")).toBe("This replay holds no round");
        expect(textOf(empty.host, ".replay-state__detail")).toBe(
            "The recording stops before the first deal.",
        );
        expect(textOf(damaged.host, ".replay-state__detail")).toBe(
            "The recording stops before the first deal. Record 2 could not be read.",
        );
        expect(logged).toHaveBeenCalledExactlyOnceWith(
            "The replay is damaged:",
            expect.stringMatching(/^Record 2: /),
        );
    });

    it("says a replay that throws while it is read cannot be shown, without a retry, the error on the console", async () => {
        const thrown = new Error("settings unreadable");
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { answer, failPrefsLoad, host } = mountReplay();
        failPrefsLoad(thrown);

        await answer({ content: engineReplayBytes("riichi"), ok: true });

        expect(textOf(host, ".replay-state__title")).toBe("This replay cannot be shown");
        expect(host.querySelector(".replay-state__links button")).toBeNull();
        expect(logged).toHaveBeenCalledWith("The replay could not be shown:", thrown);
    });

    it("says a replay that throws while a held button repeats cannot be shown, arming no further repeat", async () => {
        const { links, reads } = drawnLinks();
        vi.spyOn(console, "error").mockImplementation(() => {});
        const { clock, dispose, host } = await mountLoadedReplay("riichi", "?round=0&step=0", {
            links,
        });

        button(host, ".replay-controls__move--next").dispatchEvent(pointer("pointerdown"));
        expect(position(host)).toBe("East 1 Step 2 of 28");

        reads.throwing = 1;
        clock.advanceTo(HOLD_DELAY_MS);
        expect(textOf(host, ".replay-state__title")).toBe("This replay cannot be shown");
        expect(
            clock.timers.find((timer) => timer.at === HOLD_DELAY_MS + HOLD_REPEAT_MS),
        ).toBeUndefined();

        dispose();
        expect(clock.timers.filter((timer) => !timer.cancelled)).toEqual([]);
    });

    it("says a replay that throws while autoplay steps cannot be shown, its timers stopped and the error on the console", async () => {
        const { links, reads } = drawnLinks();
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { clock, host } = await mountLoadedReplay("full_game", "?round=11&step=140", {
            links,
        });
        reads.throwing = 1;

        button(host, ".replay-controls__play").click();
        runTimers(clock);

        expect(textOf(host, ".replay-state__title")).toBe("This replay cannot be shown");
        expect(logged).toHaveBeenCalledWith("The replay could not be shown:", expect.any(Error));
        expect(clock.timers.filter((timer) => !timer.cancelled)).toEqual([]);
    });

    it("clears its host on dispose and takes no key afterwards", async () => {
        const { dispose, host } = await mountLoadedReplay();
        const root = rootOf(host);

        dispose();
        pressKey(root, "ArrowRight");

        expect(host.childElementCount).toBe(0);
    });

    it("aborts the load and a waiting retry on dispose, and renders nothing from a load that settles afterwards", async () => {
        const waiting = mountReplay();
        await waiting.answer({ ok: false, status: 404 });
        waiting.dispose();
        waiting.clock.advanceTo(10_000);
        await settle();
        expect(waiting.signals).toHaveLength(1);
        expect(waiting.signals[0].aborted).toBe(true);

        const loading = mountReplay();
        loading.dispose();
        await loading.answer({ content: engineReplayBytes("riichi"), ok: true });
        expect(loading.host.childElementCount).toBe(0);
    });
});
