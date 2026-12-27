import { type MountedView } from "@ronin/shared/router";

import { type Session, fetchSession } from "@/app/session";
import { learnStore, syncProgress } from "@/learn/progress";
import { type LearnState, openCourse } from "@/learn/state";
import { renderLearn } from "@/learn/ui";

export function mountLearnView(
    host: HTMLElement,
    params: Readonly<Record<string, string>>,
    knownSession: Session | null,
): MountedView {
    const state: LearnState = {
        completed: learnStore().load(),
        course: openCourse(params.course),
    };
    let disposed = false;
    function render(): void {
        renderLearn(host, state);
    }

    async function sync(): Promise<void> {
        const completed = await syncProgress(knownSession ?? (await fetchSession()));
        if (!disposed && completed !== null) {
            state.completed = completed;
            render();
        }
    }

    render();
    void sync();
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
        },
    };
}
