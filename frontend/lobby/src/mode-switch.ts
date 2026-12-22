import { type TemplateResult, html } from "lit-html";

import { GAME_MODES, type GameMode } from "@/game-modes";
import { t } from "@/i18n";

interface Segment {
    readonly label: string;
    readonly press: () => void;
    readonly pressed: boolean;
}

function segmentsTemplate(segments: readonly Segment[]): TemplateResult {
    return html`<div class="mode-switch" role="group" aria-label=${t("game_mode.label")}>
        ${segments.map(
            (segment) =>
                html`<button
                    type="button"
                    aria-pressed=${segment.pressed ? "true" : "false"}
                    @click=${segment.press}
                >
                    ${segment.label}
                </button>`,
        )}
    </div>`;
}

function modeSegment(
    mode: GameMode,
    shown: GameMode | null,
    select: (mode: GameMode) => void,
): Segment {
    return {
        label: t(mode.playersKey),
        press: () => {
            select(mode);
        },
        pressed: mode === shown,
    };
}

/** One segment per mode: a page that never mixes the modes' games. */
export function modeSwitchTemplate(
    shown: GameMode,
    select: (mode: GameMode) => void,
): TemplateResult {
    return segmentsTemplate(GAME_MODES.map((mode) => modeSegment(mode, shown, select)));
}

/** Every mode's games first, then one segment per mode: a list that narrows to one mode. */
export function modeFilterTemplate(
    shown: GameMode | null,
    select: (mode: GameMode | null) => void,
): TemplateResult {
    const any: Segment = {
        label: t("game_mode.any"),
        press: () => {
            select(null);
        },
        pressed: shown === null,
    };
    return segmentsTemplate([any, ...GAME_MODES.map((mode) => modeSegment(mode, shown, select))]);
}
