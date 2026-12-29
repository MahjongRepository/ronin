import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { type MountedView } from "@ronin/shared/router";

import { type Session, fetchSession } from "@/app/session";
import {
    firstOpenQuestion,
    goToStep,
    isRecap,
    isTapExplained,
    tapItem,
} from "@/learn/lesson-state";
import { type Progress, knownCompleted, saveFinishedLesson, syncProgress } from "@/learn/progress";
import { type LearnState, type PlayedLesson, openCourse, openLesson } from "@/learn/state";
import { dropTextSelection, limitDoubleClicksToText } from "@/learn/text-selection";
import { renderLearn } from "@/learn/ui";
import { followTiles } from "@/tiles";

const achievementSetting = achievementSettingStore();

function keepProgress(state: LearnState, { completed, hasNewAchievements }: Progress): void {
    state.completed = completed;
    state.hasNewAchievements = hasNewAchievements;
    state.sync = "settled";
}

export function mountLearnView(
    host: HTMLElement,
    params: Readonly<Record<string, string>>,
    knownSession: Session | null,
): MountedView {
    const course = openCourse(params.course);
    const played = openLesson(course, params.lesson, window.location.search);
    const state: LearnState = {
        completed: [],
        course,
        doneBefore: knownCompleted(),
        hasNewAchievements: false,
        played,
        save: null,
        session: knownSession,
        sync: "running",
    };
    let disposed = false;

    async function sync(): Promise<void> {
        state.session ??= await fetchSession();
        state.doneBefore = knownCompleted();
        render();
        const progress = await syncProgress(state.session);
        if (progress === null) {
            state.sync = "failed";
        } else {
            keepProgress(state, progress);
        }
        render();
    }

    async function save({ lesson }: PlayedLesson): Promise<void> {
        state.save = "running";
        render();
        await syncing;
        if (state.completed.includes(lesson.id)) {
            state.save = null;
            render();
            return;
        }
        state.session ??= await fetchSession();
        const progress = await saveFinishedLesson(state.session, lesson.id);
        state.save = progress === null ? "failed" : null;
        if (progress !== null) {
            keepProgress(state, progress);
        }
        render();
    }

    function tap(lesson: PlayedLesson, item: number): void {
        dropTextSelection();
        const wasOpen = firstOpenQuestion(lesson.state) !== null;
        tapItem(lesson.state, item);
        if (wasOpen && firstOpenQuestion(lesson.state) === null) {
            void save(lesson);
        }
        render();
        const visit = lesson.state.visits[lesson.state.step - 1];
        if (visit !== undefined && isTapExplained(visit)) {
            host.querySelector("[data-in-place] > .lesson-feedback")?.scrollIntoView({
                block: "nearest",
            });
        }
    }

    function goTo({ state: lesson }: PlayedLesson, step: number): void {
        dropTextSelection();
        const wasRecap = isRecap(lesson);
        const pressed = document.activeElement;
        const focusVisible = pressed?.matches(":focus-visible") ?? false;
        if (!goToStep(lesson, step)) {
            return;
        }
        window.history.replaceState(window.history.state, "", `?step=${step}`);
        render();
        window.scrollTo(0, 0);
        const isBelowScreen =
            pressed !== null && pressed.getBoundingClientRect().bottom > window.innerHeight;
        if (isRecap(lesson) !== wasRecap || (focusVisible && isBelowScreen)) {
            const start = isRecap(lesson) ? ".lesson-outcome" : "h1";
            host.querySelector<HTMLElement>(start)?.focus({ focusVisible, preventScroll: true });
        }
    }

    function render(): void {
        if (disposed) {
            return;
        }
        renderLearn(host, state, achievementSetting.load().shown, {
            goTo: (step) => {
                if (played !== null) {
                    goTo(played, step);
                }
            },
            saveAgain: () => {
                if (played !== null) {
                    void save(played);
                }
            },
            tap: (item) => {
                if (played !== null) {
                    tap(played, item);
                }
            },
        });
    }

    const stopFollowingTiles = course === null ? null : followTiles(render);
    const stopLimitingDoubleClicks = played === null ? null : limitDoubleClicksToText();
    render();
    const syncing = sync();
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
            stopFollowingTiles?.();
            stopLimitingDoubleClicks?.();
        },
    };
}
