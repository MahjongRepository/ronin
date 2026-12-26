import { type TemplateResult, html, nothing } from "lit-html";

import {
    type RevealedWall,
    type RevealedWallSection,
    type RevealedWallTile,
} from "@/entities/replay/lib/replay-display";
import { type ShownWallSection } from "@/entities/replay/model/wall-progress";
import { GameRules } from "@/entities/table";
import { FlatTile } from "@/entities/tile";
import { wallCheckUrl } from "@/shared/config";
import { type MessageKey, t } from "@/shared/i18n";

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

function WallValue(label: string, value: string): TemplateResult {
    return html`<div>
        <p class="replay-wall__label">${label}</p>
        <p class="replay-wall__value">${value}</p>
    </div>`;
}

const SECTION_NAMES: Readonly<Record<ShownWallSection, MessageKey>> = {
    dora_indicators: "game.board.dora_indicators",
    draws: "replay.wall.draws",
    replacement_tiles: "replay.wall.replacement_tiles",
    ura_dora_indicators: "replay.wall.ura_dora_indicators",
};

const SHADE_CLASSES: Readonly<Record<RevealedWallTile["shade"], string>> = {
    coming_to_viewed_seat: "replay-wall__tile--coming",
    gone: "replay-wall__tile--gone",
    gone_to_viewed_seat: "replay-wall__tile--gone replay-wall__tile--viewed",
    none: "",
    unrevealed: "replay-wall__tile--unrevealed",
};

function WallTiles({ section, tiles }: RevealedWallSection): TemplateResult {
    return html`<div class="replay-wall__section replay-wall__section--${section.replaceAll("_", "-")}">
        <p class="replay-wall__label">${t(SECTION_NAMES[section])}</p>
        <div class="replay-wall__tiles">
            ${tiles.map(
                ({ face, shade, title }) =>
                    html`<span
                        class="replay-wall__tile ${SHADE_CLASSES[shade]}"
                        role="img"
                        title=${title}
                        >${FlatTile(face)}</span
                    >`,
            )}
        </div>
    </div>`;
}

function WallCheck({ onCopy, wall }: Pick<WallPanelProps, "onCopy" | "wall">): TemplateResult {
    return html`<details class="replay-wall__check">
        <summary>${t("replay.wall.check")}</summary>
        <div class="replay-wall__check-body">
            ${WallValue(t("game.wall_hash.title"), wall.hash)}
            ${WallValue(t("replay.wall.code"), wall.code)}
            ${WallValue(t("replay.wall.salt"), wall.salt)}
            <div class="replay-wall__actions">
                <button type="button" class="replay-wall__copy" @click=${onCopy}>
                    ${t("replay.wall.copy_code_and_salt")}
                </button>
                <a class="secondary" role="button" href=${wallCheckUrl()} target="_blank" rel="noopener">${t("game.wall_hash.check")}</a>
            </div>
        </div>
    </details>`;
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
            ${
                wall.rules === null
                    ? nothing
                    : html`<section class="replay-wall__rules">
                          <h3 class="replay-wall__label">${t("game.info.rules")}</h3>
                          ${GameRules(wall.rules)}
                      </section>`
            }
            <div class="replay-wall__sections">${wall.sections.map(WallTiles)}</div>
            ${WallCheck({ onCopy, wall })}
        </div>
    </section>`;
}
