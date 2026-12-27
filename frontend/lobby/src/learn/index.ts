import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { type MountedView } from "@ronin/shared/router";

import { type Session, fetchSession } from "@/app/session";
import { firstOpenQuestion, goToStep, isRecap, tapItem } from "@/learn/lesson-state";
import { type Progress, learnStore, saveFinishedLesson, syncProgress } from "@/learn/progress";
import { type LearnState, type PlayedLesson, openCourse, openLesson } from "@/learn/state";
import { renderLearn } from "@/learn/ui";
import { followTiles } from "@/tiles";

function keepProgress(state: LearnState, { completed, hasNewAchievements }: Progress): void {
    state.completed = completed;
    state.hasNewAchievement = hasNewAchievements && achievementSettingStore().load().shown;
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
        completed: learnStore().load(),
        course,
        hasNewAchievement: false,
        played,
        save: null,
        session: knownSession,
        sync: "running",
    };
    let disposed = false;

    async function sync(): Promise<void> {
        state.session ??= await fetchSession();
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
        if (state.sync === "settled" && state.completed.includes(lesson.id)) {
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
        const wasOpen = firstOpenQuestion(lesson.state) !== null;
        tapItem(lesson.state, item);
        if (wasOpen && firstOpenQuestion(lesson.state) === null) {
            void save(lesson);
        }
        render();
    }

    function goTo({ state: lesson }: PlayedLesson, step: number): void {
        const wasRecap = isRecap(lesson);
        const focusVisible = document.activeElement?.matches(":focus-visible") ?? false;
        if (!goToStep(lesson, step)) {
            return;
        }
        window.history.replaceState(window.history.state, "", `?step=${step}`);
        render();
        window.scrollTo(0, 0);
        if (isRecap(lesson) !== wasRecap) {
            const entered = host.querySelector<HTMLElement>(wasRecap ? "h1" : ".lesson-outcome");
            entered?.focus({ focusVisible, preventScroll: true });
        }
    }

    function render(): void {
        if (disposed) {
            return;
        }
        renderLearn(host, state, {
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

    const stopFollowingTiles = played === null ? null : followTiles(render);
    render();
    const syncing = sync();
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
            stopFollowingTiles?.();
        },
    };
}
