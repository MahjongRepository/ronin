import { type TemplateResult, html, nothing } from "lit-html";

import { type RevealedWall } from "@/entities/replay/lib/replay-display";
import { wallCheckUrl } from "@/shared/config";
import { t } from "@/shared/i18n";

import { REPLAY_WALL_ID } from "./replay-controls";

export interface WallPanelProps {
    readonly wall: RevealedWall;
    readonly onCopy: () => void;
    readonly onClose: () => void;
}

export const WALL_CLOSE_FOCUS_KEY = "replay-wall-close";

export const WALL_PANEL_SELECTOR = "[data-replay-wall]";

function onPanelKeydown(event: KeyboardEvent, onClose: () => void): void {
    if (event.key !== "Escape") {
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    onClose();
}

function WallValue(label: string, value: string | null): TemplateResult | typeof nothing {
    return value === null
        ? nothing
        : html`<div>
              <p class="replay-wall__label">${label}</p>
              <p class="replay-wall__value">${value}</p>
          </div>`;
}

export function WallPanel({ onClose, onCopy, wall }: WallPanelProps): TemplateResult {
    return html`<section
        class="replay-wall"
        data-replay-wall
        id=${REPLAY_WALL_ID}
        aria-label=${t("replay.wall.title")}
        @keydown=${(event: KeyboardEvent) => onPanelKeydown(event, onClose)}
    >
        <header class="replay-wall__head">
            <h2 class="replay-wall__title">${t("replay.wall.title")}</h2>
            <button
                type="button"
                class="replay-wall__close"
                aria-label=${t("common.close")}
                data-focus-key=${WALL_CLOSE_FOCUS_KEY}
                @click=${onClose}
            >
                ×
            </button>
        </header>
        <div class="replay-wall__body">
            ${wall.hash === null ? html`<p class="replay-wall__no-hash">${t("replay.wall.no_hash")}</p>` : nothing}
            ${WallValue(t("game.wall_hash.title"), wall.hash)}
            ${WallValue(t("replay.wall.code"), wall.code)}
            ${WallValue(t("replay.wall.salt"), wall.salt)}
            <div class="replay-wall__actions">
                <button type="button" class="replay-wall__copy" @click=${onCopy}>
                    ${t(wall.salt === null ? "replay.wall.copy_code" : "replay.wall.copy_code_and_salt")}
                </button>
                <a class="secondary" role="button" href=${wallCheckUrl()} target="_blank" rel="noopener">${t("game.wall_hash.check")}</a>
            </div>
        </div>
    </section>`;
}
