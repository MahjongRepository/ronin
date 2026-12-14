import { type Clock } from "@/shared/clock";
import { type LoadStatus, type RetryingLoad, type TileSet, startRetryingLoad } from "@/shared/lib";

/**
 * Where the tile faces stand: a sprite loading with none shown yet, a set's faces shown, a failed load waiting for its
 * next try, or every try spent until the browser comes back online.
 */
export type TileSpriteStatus = LoadStatus;

/** The tile sprite as its readers see it: the live game's board says when the faces are missing. */
export type TileSprite = Pick<RetryingLoad<void>, "status" | "subscribe">;

/** The tile sprite and the call that loads another set's faces over it. */
export interface TileSprites extends TileSprite {
    /** Load `set`'s faces in place of any load under way; a set already shown loads nothing. */
    readonly show: (set: TileSet) => void;
}

export interface TileSpriteDeps {
    /** A set's sprite markup; rejects on a failed request or an answer that is not OK. */
    readonly fetchSprite: (set: TileSet) => Promise<string>;
    /** Put the markup's symbols in the document in place of any earlier set's; throws on markup holding none. */
    readonly inject: (sprite: string) => void;
    /** A picked set's load spent its tries while `set`'s faces stay shown: make `set` the choice again. */
    readonly keepShown: (set: TileSet) => void;
    readonly setTimer: Clock["setTimer"];
    /** Call `listener` each time the browser comes back online; returns the call that stops it. */
    readonly onOnline: (listener: () => void) => () => void;
    readonly reportFailure: (error: unknown) => void;
}

interface ActiveLoad {
    readonly set: TileSet;
    readonly load: RetryingLoad<void>;
}

/** The shown set's faces and the one load under way, each later pick stopping the load before it. */
class SpriteSwitch implements TileSprites {
    private readonly deps: TileSpriteDeps;
    private readonly listeners = new Set<(status: TileSpriteStatus) => void>();
    private installed: TileSet | null = null;
    private active: ActiveLoad | null = null;
    private current: TileSpriteStatus = "loading";

    constructor(deps: TileSpriteDeps, set: TileSet) {
        this.deps = deps;
        this.show(set);
    }

    readonly status = (): TileSpriteStatus => this.current;

    readonly subscribe = (listener: (status: TileSpriteStatus) => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    readonly show = (set: TileSet): void => {
        this.active?.load.stop();
        this.active = null;
        if (set !== this.installed) {
            this.active = this.startLoad(set);
        }
        this.update();
    };

    private startLoad(set: TileSet): ActiveLoad {
        const load = startRetryingLoad({
            ...this.deps,
            load: async () => {
                const sprite = await this.deps.fetchSprite(set);
                this.install(set, load, sprite);
            },
        });
        load.subscribe((status) => this.follow(status));
        return { load, set };
    }

    /** Inject a fetched sprite unless a later pick stopped its load while it was fetched. */
    private install(set: TileSet, load: RetryingLoad<void>, sprite: string): void {
        if (this.active?.load !== load) {
            return;
        }
        this.deps.inject(sprite);
        this.installed = set;
    }

    private follow(status: LoadStatus): void {
        if (status === "failed" && this.installed !== null) {
            this.deps.keepShown(this.installed);
            return;
        }
        this.update();
    }

    private update(): void {
        const next = this.installed === null ? (this.active?.load.status() ?? "loading") : "ready";
        if (next === this.current) {
            return;
        }
        this.current = next;
        for (const listener of this.listeners) {
            listener(next);
        }
    }
}

/**
 * Start loading `set`'s tile sprite, fetched as an asset rather than imported as a module so a failed request can be
 * tried again, with the retries of `startRetryingLoad`; markup the injector refuses counts as a failed try. The status
 * stays ready while one set's faces are shown, whatever a later pick's load does.
 */
export function loadTileSprites(deps: TileSpriteDeps, set: TileSet): TileSprites {
    return new SpriteSwitch(deps, set);
}
