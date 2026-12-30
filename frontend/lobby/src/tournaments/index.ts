import { type MountedView } from "@ronin/shared/router";

import { redrawElapsedTimes } from "@/current-games";
import { openLobbyDialog, registerDialogDismissal } from "@/lobby-dialog";
import { drawCreateDialog } from "@/tournaments/create-dialog-ui";
import { createTournament, loadTournaments } from "@/tournaments/handlers";
import { type NewTournament, createTournamentsState } from "@/tournaments/state";
import { renderTournaments } from "@/tournaments/ui";

export interface TournamentsViewDeps {
    readonly navigate: (url: string) => void;
}

let createDialog: HTMLDialogElement | null = null;

registerDialogDismissal(() => createDialog?.close());

export function mountTournamentsView(host: HTMLElement, deps: TournamentsViewDeps): MountedView {
    const state = createTournamentsState();
    let disposed = false;
    const context = {
        isDisposed: () => disposed,
        navigate: deps.navigate,
        render,
    };
    const dialogActions = {
        cancel: () => createDialog?.close(),
        create: (tournament: NewTournament) => void createTournament(state, context, tournament),
    };
    function openCreateDialog(): void {
        state.createFailed = false;
        createDialog = openLobbyDialog({
            draw: (dialog) => drawCreateDialog(dialog, state, dialogActions),
            onClose: () => {
                createDialog = null;
            },
        });
    }

    function render(): void {
        renderTournaments(host, state, { openCreateDialog });
        if (createDialog !== null) {
            drawCreateDialog(createDialog, state, dialogActions);
        }
    }

    render();
    void loadTournaments(state, context);
    const stopRedraws = redrawElapsedTimes(render);
    return {
        rerender: render,
        unmount: () => {
            disposed = true;
            stopRedraws();
            createDialog?.close();
        },
    };
}
