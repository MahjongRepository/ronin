import { type TemplateResult, html } from "lit-html";

import {
    GAME_LENGTHS,
    GAME_LENGTH_NAMES,
    GAME_MODES,
    type GameMode,
    type LengthChoice,
} from "@/game-modes";
import { t } from "@/i18n";

export interface Segment {
    readonly label: string | TemplateResult;
    readonly press: () => void;
    readonly pressed: boolean;
}

export function segmentsTemplate(
    segments: readonly Segment[],
    label: string,
    disabled = false,
): TemplateResult {
    return html`<div class="mode-switch" role="group" aria-label=${label}>
        ${segments.map(
            (segment) =>
                html`<button
                    type="button"
                    aria-pressed=${segment.pressed ? "true" : "false"}
                    ?disabled=${disabled}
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
    label: Segment["label"] = t(mode.playersKey),
): Segment {
    return {
        label,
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
    labelOf?: (mode: GameMode) => Segment["label"],
): TemplateResult {
    return segmentsTemplate(
        GAME_MODES.map((mode) => modeSegment(mode, shown, select, labelOf?.(mode))),
        t("game_mode.label"),
    );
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
    return segmentsTemplate(
        [any, ...GAME_MODES.map((mode) => modeSegment(mode, shown, select))],
        t("game_mode.label"),
    );
}

export function lengthFilterTemplate(
    shown: LengthChoice,
    select: (length: LengthChoice) => void,
): TemplateResult {
    return segmentsTemplate(
        [null, ...GAME_LENGTHS].map((length) => ({
            label: t(length === null ? "game_mode.any" : GAME_LENGTH_NAMES[length]),
            press: () => {
                select(length);
            },
            pressed: length === shown,
        })),
        t("game_length.label"),
    );
}
