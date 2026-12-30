import { type Locale, pageLocale } from "@ronin/shared/locale";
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
    courseTally,
    endsCourse,
    lessonOutcome,
    lessonPath,
    nextLesson,
} from "@/learn/state";

export interface LessonPlace {
    readonly course: Course;
    readonly learn: LearnState;
    readonly played: PlayedLesson;
    readonly showsAchievements: boolean;
}

type RecapNote = "browser_only" | "new_achievement" | "not_saved" | "saving";

function finishedCourse({ course, learn }: LessonPlace): boolean {
    const { done, open } = courseTally(course, learn.completed);
    return done === open;
}

function shownNote(place: LessonPlace): RecapNote | null {
    const { learn, showsAchievements } = place;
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
    return hasNewAchievements && showsAchievements && finishedCourse(place)
        ? "new_achievement"
        : null;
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

const RULES_OVERVIEWS: Readonly<Record<Locale, string>> = {
    en: "https://riichi.wiki/Rules_overview",
    ja: "https://ja.wikipedia.org/wiki/麻雀のルール",
    ru: "https://mahjong.click/ru/wiki/rules-overview",
};

function rulesOverviewLink(): TemplateResult {
    return html`<a href=${RULES_OVERVIEWS[pageLocale()]} target="_blank" rel="noopener">${t("learn.recap.rules_overview")}</a>`;
}

function finishedText({ course, learn, played }: LessonPlace): TemplateResult {
    return endsCourse(course, played.lesson, learn.completed)
        ? html`<strong>${checkIcon()}${t("learn.recap.course_finished")}</strong>
              <span>${t("learn.recap.farewell")}</span>
              <span>${tParts("learn.recap.read_more", { overview: rulesOverviewLink() })}</span>`
        : html`<strong>${checkIcon()}${t("learn.recap.finished")}</strong>`;
}

function outcomeBody(
    place: LessonPlace,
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
    return html`${finishedText(place)}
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
                    ${outcomeBody(place, "finished", note, saveAgain)}
                </div>`,
        )}
        <div role="status" data-tone=${OUTCOME_TONES[outcome] ?? nothing}>
            ${outcomeBody(place, outcome, shownNote(place), saveAgain)}
        </div>
    </div>`;
}

function moveOn({ course, learn: { session }, played }: LessonPlace): TemplateResult {
    const next = nextLesson(course, played.lesson);
    if (next !== null) {
        return html`<a class="lobby-link-btn lesson-next" href=${lessonPath(course, next)}
            >${t("learn.recap.next_lesson", { lesson: t(next.title) })}</a
        >`;
    }
    const playPath = session?.user === null ? "/login" : "/";
    return html`<a class="lobby-link-btn" href=${playPath}>${t("learn.recap.play")}</a>`;
}

function finishedMoves(place: LessonPlace): TemplateResult {
    return html`<a class="lobby-link-btn secondary" href=${coursePath(place.course)}
            >${t("learn.recap.to_course")}</a
        >
        ${moveOn(place)}`;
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
    return html`<ul class="lesson-recap">
            ${played.content.recap.map((line) => html`<li>${line}</li>`)}
        </ul>
        <div class="lesson-moves">
            ${outcome === "finished" ? finishedMoves(place) : nothing}
            ${outcome === "unfinished" ? unfinishedMoves(played, goTo) : nothing}
        </div>`;
}
