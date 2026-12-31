import { type TemplateResult, html, nothing } from "lit-html";

import { type GameLength, type GameMode } from "@/game-modes";
import { type MessageKey, formatNumber, t } from "@/i18n";
import { segmentsTemplate } from "@/mode-switch";
import { placeLabels } from "@/stats/place-labels";
import { type RecentOfLength, type RecentSize, recentSizes } from "@/stats/player-state";

const RECENT_TITLES: Readonly<Record<GameLength, MessageKey>> = {
    hanchan: "stats.recent.hanchan",
    tonpusen: "stats.recent.tonpusen",
};

const PLOT_WIDTH = 100;
const DENSE_GAMES = 20;

interface SizeChoice {
    readonly select: (size: RecentSize) => void;
    readonly size: RecentSize;
}

/** Each game's "x y" in the plot, whose rows are one unit high. */
function plotPoints(places: readonly number[]): readonly string[] {
    const steps = places.length - 1;
    return places.map((place, index) => {
        const across = steps === 0 ? PLOT_WIDTH / 2 : (index * PLOT_WIDTH) / steps;
        return `${across.toFixed(2)} ${String(place - 0.5)}`;
    });
}

/** Strokes of almost no length, whose round caps stay circles while the plot stretches to its box. */
function dotsPath(points: readonly string[]): string {
    return points.map((point) => `M${point}h.001`).join("");
}

function plotTemplate(places: readonly number[], mode: GameMode): TemplateResult {
    const points = plotPoints(places);
    const grid = placeLabels(mode).map((_label, index) => `M0 ${String(index + 0.5)}h100`);
    const viewBox = `0 0 ${String(PLOT_WIDTH)} ${String(mode.seatCount)}`;
    const label = t("stats.recent.chart", {
        places: places.map((place) => formatNumber(place)).join(", "),
    });
    return html`<div class="stats-recent">
        <div class="stats-recent-places" aria-hidden="true">
            ${placeLabels(mode).map((place) => html`<span>${t(place)}</span>`)}
        </div>
        <svg viewBox=${viewBox} preserveAspectRatio="none" role="img" aria-label=${label}>
            <path class="stats-recent-grid" d=${grid.join("")}></path>
            <path class="stats-recent-line" d=${`M${points.join("L")}`}></path>
            <path
                class="stats-recent-dots"
                data-dense=${places.length > DENSE_GAMES ? "true" : "false"}
                d=${dotsPath(points)}
            ></path>
        </svg>
    </div>`;
}

function sizeSwitch(
    sizes: readonly RecentSize[],
    shown: number,
    choice: SizeChoice,
): TemplateResult {
    const segments = sizes.map((size) => ({
        label: formatNumber(size),
        press: () => {
            choice.select(size);
        },
        pressed: size === shown,
    }));
    return segmentsTemplate(segments, t("stats.recent.size"));
}

/** The places of the latest games, the newest on the right; `recent` holds them oldest first. */
export function recentGamesBlock(
    { length, recent }: RecentOfLength,
    mode: GameMode,
    choice: SizeChoice,
): TemplateResult | typeof nothing {
    if (recent.length === 0) {
        return nothing;
    }
    const sizes = recentSizes(recent.length);
    const shown = Math.min(choice.size, Math.max(...sizes));
    return html`<section class="stats-block">
        <div class="stats-block-header stats-recent-header">
            <h4>${t(RECENT_TITLES[length])}</h4>
            ${sizes.length > 1 ? sizeSwitch(sizes, shown, choice) : nothing}
        </div>
        ${plotTemplate(recent.slice(-shown), mode)}
    </section>`;
}
