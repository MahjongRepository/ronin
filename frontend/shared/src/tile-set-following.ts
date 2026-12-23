import { nothing } from "lit-html";
import { AsyncDirective } from "lit-html/async-directive.js";
import { directive } from "lit-html/directive.js";

import { pageTileSet, subscribeTileSet } from "./tile-set";
import { type TileSet } from "./tile-sets";

type ValueOfTileSet = (chosen: TileSet) => string;

class TileSetFollowing extends AsyncDirective {
    private shownValue: ValueOfTileSet | null = null;
    private stopFollowing: (() => void) | null = null;

    render(valueOf: ValueOfTileSet): string {
        this.shownValue = valueOf;
        this.follow();
        return valueOf(pageTileSet());
    }

    protected override disconnected(): void {
        this.stopFollowing?.();
        this.stopFollowing = null;
    }

    protected override reconnected(): void {
        this.follow();
        this.show(pageTileSet());
    }

    private show(chosen: TileSet): void {
        this.setValue(this.shownValue?.(chosen) ?? nothing);
    }

    private follow(): void {
        if (this.stopFollowing === null && this.isConnected) {
            this.stopFollowing = subscribeTileSet((chosen) => this.show(chosen));
        }
    }
}

export const followTileSet = directive(TileSetFollowing);
