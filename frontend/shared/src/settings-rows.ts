import { type TemplateResult, html, nothing } from "lit-html";

export interface SwitchRowProps {
    readonly on: boolean;
    readonly onToggle: () => void;
}

interface SwitchRowLabel {
    readonly setting: string;
    readonly name: string;
    readonly icon?: TemplateResult;
    readonly picture?: TemplateResult;
    readonly slider?: TemplateResult;
}

interface ChoiceRowProps {
    readonly setting: string;
    readonly name: string;
    readonly choices: TemplateResult | readonly TemplateResult[];
    readonly disabled?: boolean;
}

type GroupRow = TemplateResult | typeof nothing;

export function SettingsGroup(rows: readonly GroupRow[]): GroupRow {
    return rows.every((row) => row === nothing)
        ? nothing
        : html`<div class="settings__group">${rows}</div>`;
}

export function SwitchRow(label: SwitchRowLabel, { on, onToggle }: SwitchRowProps): TemplateResult {
    return html`<div class="settings__row" data-setting=${label.setting}>
        ${label.icon ?? nothing}<span class="settings__name" aria-hidden="true">${label.name}</span>
        ${label.picture ?? nothing}${label.slider ?? nothing}
        <button
            type="button"
            class="secondary settings__switch"
            role="switch"
            aria-label=${label.name}
            aria-checked=${String(on)}
            @click=${onToggle}
        ><span class="settings__track" aria-hidden="true"></span></button>
    </div>`;
}

export function ChoiceRow({ choices, disabled, name, setting }: ChoiceRowProps): TemplateResult {
    return html`<div
        class="settings__row settings__row--choice"
        data-setting=${setting}
        data-disabled=${String(disabled ?? false)}
        role="group"
        aria-label=${name}
    >
        <span class="settings__name" aria-hidden="true">${name}</span>
        <span class="settings__choices">${choices}</span>
    </div>`;
}
