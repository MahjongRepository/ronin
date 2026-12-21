import { type InputSetting } from "@ronin/shared/input-setting";
import { type TemplateResult, html } from "lit-html";

import { type PlayCommand } from "@/entities/client/model/play-ui";
import { CenterCountsLegend, PANEL_CONTROL_FOCUS_KEY } from "@/entities/table";
import { type MessageKey, t } from "@/shared/i18n";
import { focusOnFirstRender, keepTabInside } from "@/shared/ui";

const CLOSE: PlayCommand = { kind: "close_controls" };

interface KeyRow {
    readonly key: MessageKey;
    readonly action: MessageKey;
}

const TILE_ROWS: Readonly<Record<InputSetting["discardClicks"], KeyRow>> = {
    one: { action: "game.help.tile_action", key: "game.help.tile_key" },
    two: { action: "game.help.tile_twice_action", key: "game.help.tile_twice_key" },
};

const KEY_ROWS: readonly KeyRow[] = [
    { action: "game.help.arrows_action", key: "game.help.arrows_key" },
    { action: "game.help.activate_action", key: "game.help.activate_key" },
    { action: "game.help.digits_action", key: "game.help.digits_key" },
    { action: "game.help.escape_action", key: "game.help.escape_key" },
];

const DOUBLE_CLICK_ROW: KeyRow = {
    action: "game.help.double_click_action",
    key: "game.help.double_click_key",
};

const RIGHT_CLICK_ROW: KeyRow = {
    action: "game.help.right_click_action",
    key: "game.help.right_click_key",
};

function keyRows(input: InputSetting): readonly KeyRow[] {
    return [
        TILE_ROWS[input.discardClicks],
        ...KEY_ROWS,
        ...(input.doubleClick ? [DOUBLE_CLICK_ROW] : []),
        ...(input.rightClick ? [RIGHT_CLICK_ROW] : []),
    ];
}

/**
 * The help over the board, opened from the settings menu: the keyboard and mouse controls, each key beside what it
 * does as the input settings have it (a tile's clicks, double- and right-click only while on; a touch screen's shows
 * none), how offers are declined, and the centre's counters drawn large beside what each counts. Modal while the page makes the rest inert: Close, in its
 * head beside the title, takes the focus, so a short screen opens it at its top; Tab stays on it, and Escape closes.
 */
export function ControlsHelp(
    input: InputSetting,
    onCommand: (command: PlayCommand) => void,
): TemplateResult {
    function onKeydown(event: KeyboardEvent): void {
        if (event.key === "Tab") {
            keepTabInside(event);
            return;
        }
        if (event.key === "Escape") {
            event.preventDefault();
            onCommand(CLOSE);
        }
    }
    const rows = keyRows(input);
    return html`<div
        class="controls-help"
        role="dialog"
        aria-modal="true"
        aria-label=${t("game.help.title")}
        @keydown=${onKeydown}
    >
        <header class="controls-help__head">
            <p class="controls-help__title">${t("game.help.title")}</p>
            <button type="button" data-focus-key=${PANEL_CONTROL_FOCUS_KEY} class="secondary controls-help__close" ${focusOnFirstRender()} @click=${() => onCommand(CLOSE)}>
                ${t("common.close")}
            </button>
        </header>
        <section class="controls-help__section controls-help__section--keys" aria-label=${t("game.help.keys_heading")}>
            <h3 class="controls-help__heading">${t("game.help.keys_heading")}</h3>
            <dl class="controls-help__keys">
                ${rows.map(
                    (row) => html`<div class="controls-help__row">
                        <dt><span class="controls-help__key">${t(row.key)}</span></dt>
                        <dd>${t(row.action)}</dd>
                    </div>`,
                )}
            </dl>
        </section>
        <p class="controls-help__note">${t("game.help.decline", {
            pass: t("game.button.pass"),
            ron: t("game.call.ron"),
            tsumo: t("game.call.tsumo"),
        })}</p>
        <section class="controls-help__section" aria-label=${t("game.help.centre_heading")}>
            <h3 class="controls-help__heading">${t("game.help.centre_heading")}</h3>
            ${CenterCountsLegend()}
        </section>
    </div>`;
}
