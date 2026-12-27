import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { type MountedView } from "@ronin/shared/router";

import { type Session, fetchSession } from "@/app/session";
import { firstOpenQuestion, goToStep, tapItem } from "@/learn/lesson-state";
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
        const wasOpen = firstOpenQuestion(lesson.state) !== null;
        tapItem(lesson.state, item);
        if (wasOpen && firstOpenQuestion(lesson.state) === null) {
            void save(lesson);
        }
        render();
    }

    function render(): void {
        if (disposed) {
            return;
        }
        renderLearn(host, state, {
            goTo: (step) => {
                if (played !== null && goToStep(played.state, step)) {
                    window.history.replaceState(window.history.state, "", `?step=${step}`);
                    render();
                    window.scrollTo(0, 0);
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
