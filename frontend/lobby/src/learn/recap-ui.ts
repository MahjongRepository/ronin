import { type TemplateResult, html, nothing } from "lit-html";

import { type Course } from "@/learn/courses";
import { t, tParts } from "@/learn/i18n";
import { checkIcon } from "@/learn/icons-ui";
import { type LessonActions, firstOpenQuestion } from "@/learn/lesson-state";
import {
    LEARN_PATH,
    type LearnState,
    type LessonOutcome,
    type PlayedLesson,
    coursePath,
    lessonOutcome,
} from "@/learn/state";

export interface LessonPlace {
    readonly course: Course;
    readonly learn: LearnState;
    readonly played: PlayedLesson;
    readonly showsAchievements: boolean;
}

type RecapNote = "browser_only" | "new_achievement" | "not_saved" | "saving";

function shownNote({ learn, showsAchievements }: LessonPlace): RecapNote | null {
    const { hasNewAchievements, save, session } = learn;
    if (save === "failed") {
        return "not_saved";
    }
    if (save === "running") {
        return "saving";
    }
    if (session?.user?.isGuest !== false) {
        return "browser_only";
    }
    return hasNewAchievements && showsAchievements ? "new_achievement" : null;
}

function possibleNotes({ session }: LearnState): readonly RecapNote[] {
    return session?.user?.isGuest === false ? ["new_achievement", "not_saved"] : ["browser_only"];
}

function noteBody(note: RecapNote, saveAgain: () => void): TemplateResult {
    switch (note) {
        case "browser_only": {
            const next = new URLSearchParams({ next: LEARN_PATH });
            const register = html`<a href="/register?${next.toString()}">${t("learn.recap.register")}</a>`;
            return html`<span>${tParts("learn.recap.browser_only", { register })}</span>`;
        }
        case "new_achievement": {
            return html`<span>${t("learn.recap.new_achievement")}</span>
                <a href="/achievements">${t("learn.recap.see_achievements")}</a>`;
        }
        case "not_saved": {
            return html`<span class="lesson-outcome-failure">${t("learn.recap.not_saved")}</span>
                <button type="button" class="secondary lobby-small-btn" @click=${saveAgain}>
                    ${t("learn.recap.try_again")}
                </button>`;
        }
        case "saving": {
            return html`<span>${t("learn.recap.saving")}</span>`;
        }
    }
}

function outcomeBody(
    outcome: LessonOutcome,
    note: RecapNote | null,
    saveAgain: () => void,
): TemplateResult | typeof nothing {
    if (outcome === "unknown") {
        return nothing;
    }
    if (outcome === "unfinished") {
        return html`<span>${t("learn.recap.unfinished")}</span>`;
    }
    return html`<strong>${checkIcon()}${t("learn.recap.finished")}</strong>
        ${
            note === null
                ? nothing
                : html`<span class="lesson-outcome-note">${noteBody(note, saveAgain)}</span>`
        }`;
}

const OUTCOME_TONES: Readonly<Record<LessonOutcome, string | null>> = {
    finished: "right",
    unfinished: "named",
    unknown: null,
};

export function outcomeTemplate(place: LessonPlace, { saveAgain }: LessonActions): TemplateResult {
    const { learn, played } = place;
    const outcome = lessonOutcome(learn, played);
    return html`<div class="lesson-feedback lesson-outcome" tabindex="-1">
        ${possibleNotes(learn).map(
            (note) =>
                html`<div class="lesson-feedback-room" aria-hidden="true">
                    ${outcomeBody("finished", note, saveAgain)}
                </div>`,
        )}
        <div role="status" data-tone=${OUTCOME_TONES[outcome] ?? nothing}>
            ${outcomeBody(outcome, shownNote(place), saveAgain)}
        </div>
    </div>`;
}

function finishedMoves({ course, learn: { session } }: LessonPlace): TemplateResult {
    const playPath = session?.user === null ? "/login" : "/";
    return html`<a class="lobby-link-btn secondary" href=${coursePath(course)}
            >${t("learn.recap.to_course")}</a
        >
        <a class="lobby-link-btn" href=${playPath}>${t("learn.recap.play")}</a>`;
}

function unfinishedMoves(
    { state }: PlayedLesson,
    goTo: LessonActions["goTo"],
): TemplateResult | typeof nothing {
    const question = firstOpenQuestion(state);
    return question === null
        ? nothing
        : html`<button
                  type="button"
                  class="lesson-back"
                  @click=${() => {
                      goTo(state.visits.length);
                  }}
              >
                  ${t("learn.previous_step")}
              </button>
              <button
                  type="button"
                  @click=${() => {
                      goTo(question.step);
                  }}
              >
                  ${t("learn.recap.to_question", { number: question.number })}
              </button>`;
}

export function recapTemplate(place: LessonPlace, { goTo }: LessonActions): TemplateResult {
    const { learn, played } = place;
    const outcome = lessonOutcome(learn, played);
    const lines = played.lesson.content?.recap ?? [];
    return html`<ul class="lesson-recap">
            ${lines.map((line) => html`<li>${t(line)}</li>`)}
        </ul>
        <div class="lesson-moves">
            ${outcome === "finished" ? finishedMoves(place) : nothing}
            ${outcome === "unfinished" ? unfinishedMoves(played, goTo) : nothing}
        </div>`;
}
