import { type TemplateResult, html, nothing } from "lit-html";

import { GAME_LENGTHS, GAME_LENGTH_NAMES, type GameLength, type GameMode } from "@/game-modes";
import { type MessageKey, formatNumber, t, tParts } from "@/i18n";
import {
    type RankNextStep,
    type RankProgress,
    type RankedGame,
    type RankedMode,
    type RankedWaiting,
} from "@/lobby/ranked";
import { barTemplate } from "@/progress-bar";
import { RANK_NAMES } from "@/ranks";

export interface RankedView {
    readonly closed: boolean;
    readonly isGuest: boolean;
    readonly modeUnlessLoading: RankedMode | null;
    readonly waiting: RankedWaiting;
}

const HIDDEN_SAMPLE_GAME: RankedGame = {
    lastDropsTo: null,
    nextStep: { firstPays: 200, pointsMissing: 300, rank: "1d", worstPlace: null },
    schedule: [200, 100, 50, 0],
};

const HIDDEN_SAMPLE_PROGRESS: RankProgress = {
    bar: { end: 700, start: 100 },
    rank: "1d",
    total: 400,
};

const PLACE_POINTS = [
    "ranked.points.first",
    "ranked.points.second",
    "ranked.points.third",
] as const satisfies readonly MessageKey[];

const STEP_BY_WORST_PLACE = [
    "ranked.next.first",
    "ranked.next.top_two",
    "ranked.next.top_three",
] as const satisfies readonly MessageKey[];

function signedPoints(points: number): string {
    return formatNumber(points, { signDisplay: "exceptZero" });
}

function scheduleParts(schedule: readonly number[]): string[] {
    return schedule
        .map((points, index) => ({ index, points }))
        .filter(({ points }) => points !== 0)
        .map(({ index, points }) =>
            t(
                index === schedule.length - 1
                    ? "ranked.points.last"
                    : (PLACE_POINTS[index] ?? "ranked.points.last"),
                { points: signedPoints(points) },
            ),
        );
}

function nextStepText({ firstPays, pointsMissing, rank, worstPlace }: RankNextStep): string {
    const key = worstPlace === null ? undefined : STEP_BY_WORST_PLACE[worstPlace - 1];
    return key === undefined
        ? t("ranked.next.far", {
              missing: formatNumber(pointsMissing),
              points: signedPoints(firstPays),
              rank: t(RANK_NAMES[rank]),
          })
        : t(key, { rank: t(RANK_NAMES[rank]) });
}

function progressTemplate({ bar, rank, total }: RankProgress): TemplateResult {
    return html`<span class="lobby-ranked-progress">
        <span class="lobby-ranked-rank"
            >${t("ranked.progress", { rank: t(RANK_NAMES[rank]), total: formatNumber(total) })}</span
        >
        ${bar === null ? nothing : barTemplate(total - bar.start, bar.end - bar.start)}
    </span>`;
}

function guestNoteTemplate(): TemplateResult {
    const register = html`<a href="/register?next=/">${t("stats.guest_register_link")}</a>`;
    return html`<span class="lobby-ranked-guest-note"
        >${tParts("ranked.guest_note", { register })}</span
    >`;
}

function waitingTemplate(count: unknown): TemplateResult | typeof nothing {
    return typeof count === "number" && count > 0
        ? html`<span class="lobby-ranked-waiting">${t("ranked.waiting", { count })}</span>`
        : nothing;
}

function playTemplate(gameType: string, describedBy: string, closed: boolean): TemplateResult {
    return closed
        ? html`<button type="button" class="lobby-choice-btn" aria-describedby=${describedBy} disabled>
              ${t("lobby.action.play")}
          </button>`
        : html`<a
              href="/ranked/${gameType}"
              class="lobby-link-btn lobby-choice-btn"
              aria-describedby=${describedBy}
              >${t("lobby.action.play")}</a
          >`;
}

function gameTemplate(mode: GameMode, length: GameLength, view: RankedView): TemplateResult {
    const gameType = mode.gameTypes[length];
    const labelId = `lobby-ranked-${gameType}`;
    const game = view.modeUnlessLoading?.games.get(gameType) ?? HIDDEN_SAMPLE_GAME;
    const nextStep = view.isGuest ? null : game.nextStep;
    return html`<div class="lobby-choice">
        <span class="lobby-action-text">
            <span class="lobby-ranked-label"
                ><span id=${labelId} class="lobby-action-label">${t(GAME_LENGTH_NAMES[length])}</span>
                ${waitingTemplate(view.waiting[gameType])}</span
            >
            <span class="lobby-action-hint lobby-ranked-loaded"
                ><span class="lobby-label-parts"
                    >${scheduleParts(game.schedule).map((part) => html`<span class="lobby-label-part">${part}</span> `)}</span
                ></span
            >
            ${
                nextStep === null
                    ? nothing
                    : html`<span class="lobby-action-hint lobby-ranked-loaded">${nextStepText(nextStep)}</span>`
            }
        </span>
        ${playTemplate(gameType, `${rankedTitleId(mode)} ${labelId}`, view.closed)}
    </div>`;
}

function dropWarning(mode: RankedMode | null): TemplateResult | typeof nothing {
    const drop = [...(mode?.games.values() ?? [])].find(({ lastDropsTo }) => lastDropsTo !== null);
    return drop?.lastDropsTo
        ? html`<p class="lobby-ranked-warning">
              ${t("ranked.last_drops", { rank: t(RANK_NAMES[drop.lastDropsTo]) })}
          </p>`
        : nothing;
}

function rankedTitleId(mode: GameMode): string {
    return `lobby-ranked-title-${mode.gameType}`;
}

export function rankedTemplate(mode: GameMode, view: RankedView): TemplateResult {
    const progress = view.modeUnlessLoading?.progressUnlessGuest ?? HIDDEN_SAMPLE_PROGRESS;
    return html`<section
        class="lobby-ranked"
        aria-labelledby=${rankedTitleId(mode)}
        aria-busy=${view.modeUnlessLoading === null ? "true" : "false"}
    >
        <div class="lobby-ranked-header">
            <h3 id=${rankedTitleId(mode)}>${t("ranked.title")}</h3>
            <span class="lobby-ranked-loaded">
                ${view.isGuest ? guestNoteTemplate() : progressTemplate(progress)}
            </span>
        </div>
        <div class="lobby-choices">
            ${GAME_LENGTHS.map((length) => gameTemplate(mode, length, view))}
        </div>
        ${dropWarning(view.modeUnlessLoading)}
    </section>`;
}
