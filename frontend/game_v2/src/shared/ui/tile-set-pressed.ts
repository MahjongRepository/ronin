import { AsyncDirective } from "lit-html/async-directive.js";
import { directive } from "lit-html/directive.js";

import { DEFAULT_TILE_SET, type TileSet, pageTileSet, subscribeTileSet } from "@/shared/lib";

/** A tile set option's `aria-pressed`, kept in step with the choice even when it changes with no redraw. */
class TileSetPressed extends AsyncDirective {
    private option: TileSet = DEFAULT_TILE_SET;
    private stopFollowing: (() => void) | null = null;

    render(option: TileSet): string {
        this.option = option;
        this.follow();
        return String(option === pageTileSet());
    }

    protected override disconnected(): void {
        this.stopFollowing?.();
        this.stopFollowing = null;
    }

    protected override reconnected(): void {
        this.follow();
        this.setValue(String(this.option === pageTileSet()));
    }

    private follow(): void {
        if (this.stopFollowing === null && this.isConnected) {
            this.stopFollowing = subscribeTileSet((chosen) =>
                this.setValue(String(chosen === this.option)),
            );
        }
    }
}

export const tileSetPressed = directive(TileSetPressed);
