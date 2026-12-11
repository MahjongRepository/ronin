import {
    CHARACTER_IDS,
    type CharacterId,
    type CharacterName,
    characterName,
    isCharacterId,
} from "@ronin/shared/characters";
import { type TemplateResult, html } from "lit-html";

import { apiPost, isRecord } from "@/api";
import { t } from "@/i18n";

export interface CharacterPickerProps {
    readonly busy: boolean;
    readonly onPick: (character: CharacterId) => void;
    readonly selected: CharacterId | null;
}

const CHARACTER_SEALS: Readonly<Record<CharacterName, string>> = {
    hiroshi: "博",
    yuki: "由紀",
};

const CHARACTER_GENDER_KEYS = {
    hiroshi: "character.gender.male",
    yuki: "character.gender.female",
} as const satisfies Record<CharacterName, string>;

function parseSavedCharacter(data: unknown): CharacterId | null {
    return isRecord(data) && isCharacterId(data.character) ? data.character : null;
}

export async function saveCharacter(character: CharacterId): Promise<CharacterId | null> {
    const result = await apiPost("/api/lobby/character", { character });
    const saved = result.ok ? parseSavedCharacter(result.data) : null;
    if (saved === null) {
        console.error("character not saved", result.ok ? "invalid answer" : result.error);
    }
    return saved;
}

export function characterPickerTemplate(props: CharacterPickerProps): TemplateResult {
    return html`<div class="character-picker" role="group" aria-label=${t("character.prompt.title")}>
        ${CHARACTER_IDS.map((character) => {
            const pressed = character === props.selected;
            const name = characterName(character);
            return html`<button
                    type="button"
                    class="character-picker__option"
                    data-character=${character}
                    aria-pressed=${pressed ? "true" : "false"}
                    ?disabled=${props.busy}
                    @click=${() => props.onPick(character)}
                >
                    <span class="character-picker__seal" aria-hidden="true">${CHARACTER_SEALS[name]}</span>
                    <span class="character-picker__name">${t(`character.name.${name}` as const)}</span>
                    <span class="character-picker__gender">${t(CHARACTER_GENDER_KEYS[name])}</span>
                </button>`;
        })}
    </div>`;
}
