import { describe, expect, it, vi } from "vitest";

import { ManualClock } from "#tests/fixtures/clock";
import { type TileSpriteDeps, type TileSprites, loadTileSprites } from "@/entities/tile";
import { LOAD_RETRY_DELAYS_MS, type TileSet } from "@/shared/lib";

const SPRITE = "<svg><symbol id='tile-1m'/></svg>";

interface Fetch {
    readonly resolve: (sprite: string) => void;
    readonly reject: (error: Error) => void;
}

function deferredFetches(): {
    readonly fetches: Map<TileSet, Fetch[]>;
    readonly fetchSprite: TileSpriteDeps["fetchSprite"];
} {
    const fetches = new Map<TileSet, Fetch[]>();
    function fetchSprite(set: TileSet): Promise<string> {
        return new Promise((resolve, reject) => {
            fetches.set(set, [...(fetches.get(set) ?? []), { reject, resolve }]);
        });
    }
    return { fetchSprite, fetches };
}

function spriteDeps(overrides: Partial<TileSpriteDeps>): TileSpriteDeps {
    return {
        fetchSprite: () => Promise.resolve(SPRITE),
        inject: () => {},
        keepShown: () => {},
        onOnline: () => () => {},
        reportFailure: () => {},
        setTimer: new ManualClock().setTimer,
        ...overrides,
    };
}

async function spendRetries(clock: ManualClock, fail: () => void, tries = 0): Promise<void> {
    fail();
    const delay = LOAD_RETRY_DELAYS_MS[tries];
    if (delay === undefined) {
        return;
    }
    await vi.waitFor(() => expect(clock.timers.at(-1)?.cancelled).toBe(false));
    clock.advanceTo(clock.elapsedNow() + delay);
    await spendRetries(clock, fail, tries + 1);
}

function refuseSprite(): void {
    throw new Error("the tile sprite holds no tile symbol");
}

async function shownRonin(
    clock: ManualClock,
    overrides: Partial<TileSpriteDeps>,
): Promise<{ readonly sprites: TileSprites; readonly fetches: Map<TileSet, Fetch[]> }> {
    const { fetchSprite, fetches } = deferredFetches();
    const sprites = loadTileSprites(
        spriteDeps({ ...overrides, fetchSprite, setTimer: clock.setTimer }),
        "ronin",
    );
    fetches.get("ronin")?.[0].resolve(SPRITE);
    await vi.waitFor(() => expect(sprites.status()).toBe("ready"));
    return { fetches, sprites };
}

describe("loadTileSprites", () => {
    it("injects the fetched sprite and is ready", async () => {
        const inject = vi.fn<(sprite: string) => void>();
        const sprites = loadTileSprites(spriteDeps({ inject }), "ronin");

        await vi.waitFor(() => expect(sprites.status()).toBe("ready"));

        expect(inject).toHaveBeenCalledExactlyOnceWith(SPRITE);
    });

    it("treats sprite markup the injector refuses as a failed load", async () => {
        const sprites = loadTileSprites(spriteDeps({ inject: refuseSprite }), "ronin");

        await vi.waitFor(() => expect(sprites.status()).toBe("retrying"));
    });

    it("drops the first set's late sprite once another is picked, and reports the picked set's failure", async () => {
        const { fetchSprite, fetches } = deferredFetches();
        const inject = vi.fn<(sprite: string) => void>();
        const sprites = loadTileSprites(spriteDeps({ fetchSprite, inject }), "ronin");

        sprites.show("fluffy-stuff");
        fetches.get("ronin")?.[0].resolve("ronin");
        fetches.get("fluffy-stuff")?.[0].reject(new Error("HTTP 503"));

        await vi.waitFor(() => expect(sprites.status()).toBe("retrying"));
        expect(inject).not.toHaveBeenCalled();
    });

    it("stays ready on the shown faces while a picked set fails, then makes the shown set the choice again", async () => {
        const clock = new ManualClock();
        const keepShown = vi.fn<(set: TileSet) => void>();
        const { fetches, sprites } = await shownRonin(clock, { keepShown });
        const statuses: string[] = [];
        sprites.subscribe((status) => statuses.push(status));

        sprites.show("fluffy-stuff");
        await spendRetries(clock, () =>
            fetches.get("fluffy-stuff")?.at(-1)?.reject(new Error("offline")),
        );

        await vi.waitFor(() => expect(keepShown).toHaveBeenCalledExactlyOnceWith("ronin"));
        expect([sprites.status(), statuses]).toEqual(["ready", []]);
    });
});
