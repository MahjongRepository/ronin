import { type MountedView } from "@ronin/shared/router";

import { type Session, fetchSession } from "@/app/session";
import { goToStep, tapTile } from "@/learn/lesson-state";
import { learnStore, syncProgress } from "@/learn/progress";
import { type LearnState, openCourse, openLesson } from "@/learn/state";
import { renderLearn } from "@/learn/ui";
import { followTiles } from "@/tiles";

export function mountLearnView(
    host: HTMLElement,
    params: Readonly<Record<string, string>>,
    knownSession: Session | null,
): MountedView {
    const course = openCourse(params.course);
    const played = openLesson(course, params.lesson, window.location.search);
    const state: LearnState = { completed: learnStore().load(), course, played };
    let disposed = false;
    function render(): void {
        renderLearn(host, state, {
            goTo: (step) => {
                if (played !== null && goToStep(played.state, step)) {
                    window.history.replaceState(window.history.state, "", `?step=${step}`);
                    render();
                    window.scrollTo(0, 0);
                }
            },
            tap: (tile) => {
                if (played !== null) {
                    tapTile(played.state, tile);
                    render();
                }
            },
        });
    }

    async function sync(): Promise<void> {
        const completed = await syncProgress(knownSession ?? (await fetchSession()));
        if (!disposed && completed !== null) {
            state.completed = completed;
            render();
        }
    }

    const stopFollowingTiles = played === null ? null : followTiles(render);
    render();
    void sync();
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
            stopFollowingTiles?.();
        },
    };
}
