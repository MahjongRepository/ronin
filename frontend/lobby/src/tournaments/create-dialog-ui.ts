import { type TemplateResult, html, nothing, render } from "lit-html";

import { t } from "@/i18n";
import { EARLIEST_START, LATEST_START, readStartInput } from "@/tournaments/start";
import { type NewTournament, type TournamentsState } from "@/tournaments/state";

const TITLE_ID = "create-tournament-title";

export interface CreateDialogActions {
    readonly cancel: () => void;
    readonly create: (tournament: NewTournament) => void;
}

function createDialogTemplate(
    state: TournamentsState,
    actions: CreateDialogActions,
): TemplateResult {
    function submit(event: SubmitEvent): void {
        event.preventDefault();
        const form = event.currentTarget;
        if (!(form instanceof HTMLFormElement)) {
            return;
        }
        const name = form.elements.namedItem("name");
        const start = form.elements.namedItem("start");
        if (name instanceof HTMLInputElement && start instanceof HTMLInputElement) {
            actions.create({ name: name.value, startsAt: readStartInput(start.value) });
        }
    }
    return html`<form class="lobby-dialog__panel lobby-question create-tournament" @submit=${submit}>
        <h2 id=${TITLE_ID}>${t("tournaments.dialog_title")}</h2>
        <input type="text" name="name" required autofocus autocomplete="off"
               pattern=".*\\S.*"
               maxlength=${state.lists?.nameMaxLength ?? nothing}
               placeholder=${t("tournaments.name_label")}
               aria-label=${t("tournaments.name_label")} />
        <label class="create-tournament__start">
            ${t("tournaments.start_label")}
            <input type="datetime-local" name="start" min=${EARLIEST_START} max=${LATEST_START} />
        </label>
        ${
            state.createFailed
                ? html`<p class="create-tournament__failure" role="alert">${t("tournaments.create_failed")}</p>`
                : nothing
        }
        <div class="lobby-question__answers">
            <button type="button" class="secondary" @click=${actions.cancel}>${t("common.cancel")}</button>
            <button type="submit" ?disabled=${state.creating}>${t("tournaments.create")}</button>
        </div>
    </form>`;
}

export function drawCreateDialog(
    dialog: HTMLDialogElement,
    state: TournamentsState,
    actions: CreateDialogActions,
): void {
    dialog.setAttribute("aria-labelledby", TITLE_ID);
    render(createDialogTemplate(state, actions), dialog);
}
