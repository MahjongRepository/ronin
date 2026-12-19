import { type CharacterId } from "@ronin/shared/characters";
import { type TemplateResult, html, nothing } from "lit-html";

import { fetchSession } from "@/app/session";
import { characterPickerTemplate, saveCharacter } from "@/character/picker";
import { t } from "@/i18n";

interface DormState {
    available: boolean;
    character: CharacterId | null;
    saveFailed: boolean;
    saving: boolean;
}

interface DormContext {
    readonly isDisposed: () => boolean;
    readonly render: () => void;
}

async function loadDorm(state: DormState, context: DormContext): Promise<void> {
    const session = await fetchSession();
    const user = session?.user ?? null;
    if (context.isDisposed() || user === null || user.isGuest) {
        return;
    }
    state.available = true;
    state.character = user.character;
    context.render();
}

function showSavedCharacter(state: DormState, saved: CharacterId | null): void {
    state.saving = false;
    state.saveFailed = saved === null;
    state.character = saved ?? state.character;
}

async function pickCharacter(
    state: DormState,
    context: DormContext,
    character: CharacterId,
): Promise<void> {
    if (state.saving) {
        return;
    }
    state.saving = true;
    state.saveFailed = false;
    context.render();
    const saved = await saveCharacter(character);
    if (saved !== null) {
        void fetchSession();
    }
    if (!context.isDisposed()) {
        showSavedCharacter(state, saved);
        context.render();
    }
}

export interface DormSection {
    readonly available: () => boolean;
    readonly dispose: () => void;
    readonly template: () => TemplateResult;
}

function dormTemplate(state: DormState, onPick: (character: CharacterId) => void): TemplateResult {
    return html`<div class="settings-dorm">
        <p class="lobby-muted">${t("character.dorm.hint")}</p>
        ${
            state.saveFailed
                ? html`<div class="lobby-alert" role="alert">
                      <p>${t("character.save_failed")}</p>
                  </div>`
                : nothing
        }
        ${characterPickerTemplate({ busy: state.saving, onPick, selected: state.character })}
    </div>`;
}

export function startDormSection(render: () => void): DormSection {
    const state: DormState = {
        available: false,
        character: null,
        saveFailed: false,
        saving: false,
    };
    let disposed = false;
    const context = { isDisposed: () => disposed, render };
    void loadDorm(state, context);
    return {
        available: () => state.available,
        dispose: () => {
            disposed = true;
        },
        template: () =>
            dormTemplate(state, (character) => {
                void pickCharacter(state, context, character);
            }),
    };
}
