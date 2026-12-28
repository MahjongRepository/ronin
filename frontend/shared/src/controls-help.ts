import { type TemplateResult, html, nothing } from "lit-html";

import { type InputSetting } from "./input-setting";
import { t } from "./shared-i18n";

type HelpKey = Parameters<typeof t>[0];

interface KeyRow {
    readonly key: HelpKey;
    readonly action: HelpKey;
}

const TILE_ROWS: Readonly<Record<InputSetting["discardClicks"], KeyRow>> = {
    one: { action: "help.tile_action", key: "help.tile_key" },
    two: { action: "help.tile_twice_action", key: "help.tile_twice_key" },
};

const KEY_ROWS: readonly KeyRow[] = [
    { action: "help.tiles_action", key: "help.tiles_key" },
    { action: "help.arrows_action", key: "help.arrows_key" },
    { action: "help.draw_action", key: "help.draw_key" },
    { action: "help.calls_action", key: "help.calls_key" },
    { action: "help.riichi_action", key: "help.riichi_key" },
    { action: "help.win_action", key: "help.win_key" },
    { action: "help.nuki_action", key: "help.nuki_key" },
    { action: "help.abort_action", key: "help.abort_key" },
    { action: "help.send_action", key: "help.send_key" },
    { action: "help.confirm_action", key: "help.confirm_key" },
    { action: "help.space_twice_action", key: "help.space_twice_key" },
    { action: "help.back_action", key: "help.back_key" },
    { action: "help.escape_pass_action", key: "help.escape_pass_key" },
    { action: "help.switches_action", key: "help.switches_key" },
];

const DOUBLE_CLICK_ROW: KeyRow = {
    action: "help.double_click_action",
    key: "help.double_click_key",
};

const RIGHT_CLICK_ROW: KeyRow = {
    action: "help.right_click_action",
    key: "help.right_click_key",
};

function keyRows(input: InputSetting): readonly KeyRow[] {
    return [
        TILE_ROWS[input.discardClicks],
        ...KEY_ROWS,
        ...(input.doubleClick ? [DOUBLE_CLICK_ROW] : []),
        ...(input.rightClick ? [RIGHT_CLICK_ROW] : []),
    ];
}

/** Where the keys' hints are turned on, while they are off. */
function HintsNote(input: InputSetting): TemplateResult | typeof nothing {
    return input.keyHints
        ? nothing
        : html`<p class="controls-help__note">${t("help.hints_note")}</p>`;
}

/**
 * The keyboard and mouse controls, each key beside what it does as the input settings have it (a tile's clicks,
 * double- and right-click only while on), and where the keys' hints are turned on. A touch screen shows none of it.
 */
export function ControlsHelpKeys(input: InputSetting): TemplateResult {
    return html`<section class="controls-help__section controls-help__section--keys" aria-label=${t("help.keys_heading")}>
            <h3 class="controls-help__heading">${t("help.keys_heading")}</h3>
            <dl class="controls-help__keys">
                ${keyRows(input).map(
                    (row) => html`<div class="controls-help__row">
                        <dt><span class="controls-help__key">${t(row.key)}</span></dt>
                        <dd>${t(row.action)}</dd>
                    </div>`,
                )}
            </dl>
        </section>
        ${HintsNote(input)}`;
}

function Chevron(): TemplateResult {
    return html`<svg
        class="settings__chevron"
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
    ><path d="M4 6l4 4 4-4" /></svg>`;
}

export interface HelpRowsProps {
    readonly input: InputSetting;
    readonly open: boolean;
    readonly onToggle: () => void;
}

/** The settings' Help row, which opens the controls in place under it; a touch screen shows neither. */
export function HelpRows({ input, onToggle, open }: HelpRowsProps): TemplateResult {
    return html`<button
            type="button"
            class="secondary settings__row settings__help"
            aria-expanded=${String(open)}
            @click=${onToggle}
        ><span class="settings__name">${t("help.title")}</span>${Chevron()}</button
        >${open ? html`<div class="settings__row settings__help settings__help-panel">${ControlsHelpKeys(input)}</div>` : nothing}`;
}
