import { type TemplateResult, html, nothing } from "lit-html";

export interface SwitchRowProps {
    readonly disabled?: boolean;
    readonly on: boolean;
    readonly onToggle: () => void;
}

type SettingHint = TemplateResult | string;

interface SwitchRowLabel {
    readonly setting: string;
    readonly name: string;
    readonly icon?: TemplateResult;
    readonly picture?: TemplateResult;
    readonly slider?: TemplateResult;
    readonly hint?: SettingHint;
}

interface ChoiceRowProps {
    readonly setting: string;
    readonly name: string;
    readonly choices: TemplateResult | readonly TemplateResult[];
    readonly disabled?: boolean;
    readonly hint?: SettingHint;
}

interface ValueRowProps {
    readonly setting: string;
    readonly name: string;
    readonly value: TemplateResult | string;
    readonly hint?: SettingHint;
}

type GroupRow = TemplateResult | typeof nothing;

/** A card of rows, under its title when it has one; none while every row is left out. */
export function SettingsGroup(rows: readonly GroupRow[], title?: string): GroupRow {
    if (rows.every((row) => row === nothing)) {
        return nothing;
    }
    const group = html`<div class="settings__group">${rows}</div>`;
    return title === undefined
        ? group
        : html`<section class="settings__section" aria-label=${title}>
              <h3 class="settings__heading" aria-hidden="true">${title}</h3>
              ${group}
          </section>`;
}

function Hint(hint: SettingHint | undefined): GroupRow {
    return hint === undefined ? nothing : html`<span class="settings__hint">${hint}</span>`;
}

export function SwitchRow(
    label: SwitchRowLabel,
    { disabled, on, onToggle }: SwitchRowProps,
): TemplateResult {
    return html`<div class="settings__row" data-setting=${label.setting}>
        ${label.icon ?? nothing}<span class="settings__name" aria-hidden="true">${label.name}</span>
        ${label.picture ?? nothing}${label.slider ?? nothing}
        <button
            type="button"
            class="secondary settings__switch"
            role="switch"
            aria-label=${label.name}
            aria-checked=${String(on)}
            ?disabled=${disabled ?? false}
            @click=${onToggle}
        ><span class="settings__track" aria-hidden="true"></span></button>
        ${Hint(label.hint)}
    </div>`;
}

export function ChoiceRow({
    choices,
    disabled,
    hint,
    name,
    setting,
}: ChoiceRowProps): TemplateResult {
    return html`<div
        class="settings__row settings__row--choice"
        data-setting=${setting}
        data-disabled=${String(disabled ?? false)}
        role="group"
        aria-label=${name}
    >
        <span class="settings__name" aria-hidden="true">${name}</span>
        <span class="settings__choices">${choices}</span>
        ${Hint(hint)}
    </div>`;
}

export function ValueRow({ hint, name, setting, value }: ValueRowProps): TemplateResult {
    return html`<div class="settings__row" data-setting=${setting}>
        <span class="settings__name">${name}</span>
        <span class="settings__value">${value}</span>
        ${Hint(hint)}
    </div>`;
}
