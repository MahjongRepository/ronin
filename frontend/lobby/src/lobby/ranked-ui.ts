import { rankName } from "@ronin/shared/rank-names";
import { type TemplateResult, html, nothing } from "lit-html";

import { GAME_LENGTHS, GAME_LENGTH_NAMES, type GameLength, type GameMode } from "@/game-modes";
import { type MessageKey, formatNumber, t, tParts } from "@/i18n";
import {
    type RankProgress,
    type RankedMode,
    type RankedSchedule,
    type RankedWaiting,
} from "@/lobby/ranked";
import { barTemplate } from "@/progress-bar";

export interface RankedView {
    readonly closed: boolean;
    readonly isGuest: boolean;
    readonly modeUnlessLoading: RankedMode | null;
    readonly waiting: RankedWaiting;
}

const HIDDEN_SAMPLE_SCHEDULE: RankedSchedule = [200, 100, 50, 0];

const HIDDEN_SAMPLE_PROGRESS: RankProgress = {
    neededUnlessHighest: 1200,
    points: 1100,
    rank: "6d",
};

const PLACE_POINTS = [
    "ranked.points.first",
    "ranked.points.second",
    "ranked.points.third",
    "ranked.points.fourth",
] as const satisfies readonly MessageKey[];

function signedPoints(points: number): string {
    return formatNumber(points, { signDisplay: "exceptZero" });
}

function scheduleTemplate(schedule: RankedSchedule): (TemplateResult | typeof nothing)[] {
    return PLACE_POINTS.map((key, index) => {
        const points = schedule[index] ?? 0;
        return points === 0
            ? nothing
            : html`<span class="lobby-label-part">${t(key, { points: signedPoints(points) })}</span> `;
    });
}

function progressText({ neededUnlessHighest, points, rank }: RankProgress): string {
    const shown = { points: formatNumber(points), rank: rankName(rank) };
    return neededUnlessHighest === null
        ? t("ranked.progress", shown)
        : t("ranked.progress_to_next", { ...shown, needed: formatNumber(neededUnlessHighest) });
}

function progressTemplate(progress: RankProgress): TemplateResult {
    const { neededUnlessHighest, points } = progress;
    return html`<span class="lobby-ranked-progress">
        <span class="lobby-ranked-rank"
            >${progressText(progress)}</span
        >
        ${neededUnlessHighest === null ? nothing : barTemplate(points, neededUnlessHighest)}
    </span>`;
}

function guestNoteId(mode: GameMode): string {
    return `lobby-ranked-guest-note-${mode.gameType}`;
}

function guestNoteTemplate(mode: GameMode): TemplateResult {
    const register = html`<a href="/register?next=/">${t("stats.guest_register_link")}</a>`;
    return html`<span id=${guestNoteId(mode)} class="lobby-ranked-guest-note"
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
    const schedule =
        view.modeUnlessLoading?.scheduleByGameType.get(gameType) ?? HIDDEN_SAMPLE_SCHEDULE;
    const choiceIds = `${rankedTitleId(mode)} ${labelId}`;
    const describedBy = view.isGuest ? `${choiceIds} ${guestNoteId(mode)}` : choiceIds;
    return html`<div class="lobby-choice">
        <span class="lobby-action-text">
            <span class="lobby-ranked-label"
                ><span id=${labelId} class="lobby-action-label">${t(GAME_LENGTH_NAMES[length])}</span>
                ${waitingTemplate(view.waiting[gameType])}</span
            >
            <span class="lobby-action-hint lobby-ranked-loaded"
                ><span class="lobby-label-parts"
                    >${scheduleTemplate(schedule)}</span
                ></span
            >
        </span>
        ${playTemplate(gameType, describedBy, view.closed || view.isGuest)}
    </div>`;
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
            ${
                view.isGuest
                    ? guestNoteTemplate(mode)
                    : html`<span class="lobby-ranked-loaded">${progressTemplate(progress)}</span>`
            }
        </div>
        <div class="lobby-choices">
            ${GAME_LENGTHS.map((length) => gameTemplate(mode, length, view))}
        </div>
    </section>`;
}
