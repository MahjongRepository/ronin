import { BoardSettings, type BoardSettingsProps } from "@ronin/shared/board-settings";
import { GameSettings, type GameSettingsProps } from "@ronin/shared/game-settings";
import {
    type SettingsTabLabel,
    SettingsTabs,
    settingsTitle,
    sharedTabLabels,
} from "@ronin/shared/settings-frame";
import { type TemplateResult, html, nothing, render } from "lit-html";

import { t } from "@/i18n";

export type SettingsTab = "game" | "board" | "dorm" | "account" | "api";

export type SettingsPresentation = "page" | "dialog";

export interface SettingsTabViews {
    readonly account: TemplateResult | null;
    readonly api: TemplateResult | typeof nothing | null;
    readonly current: SettingsTab;
    readonly dorm: TemplateResult | null;
    readonly onSelect: (tab: SettingsTab) => void;
}

export interface SettingsProps {
    readonly tabs: SettingsTabViews;
    readonly board: BoardSettingsProps;
    readonly game: GameSettingsProps;
    readonly presentation: SettingsPresentation;
}

const BLOCK = "settings-page";

function shownTabLabels(tabs: SettingsTabViews): readonly SettingsTabLabel<SettingsTab>[] {
    const labels: SettingsTabLabel<SettingsTab>[] = [...sharedTabLabels()];
    if (tabs.dorm !== null) {
        labels.push({ label: t("settings.tab.dorm"), tab: "dorm" });
    }
    if (tabs.account !== null) {
        labels.push({ label: t("settings.tab.account"), tab: "account" });
    }
    if (tabs.api !== null) {
        labels.push({ label: t("settings.tab.api"), tab: "api" });
    }
    return labels;
}

function gameSettingsTemplate(props: SettingsProps): TemplateResult {
    return html`<div class="settings">${GameSettings(props.game)}</div>`;
}

function boardSettingsTemplate(props: SettingsProps): TemplateResult {
    return html`<div class="settings">
        ${BoardSettings(props.board)}
    </div>`;
}

function tabPanelContent(
    props: SettingsProps,
    tabs: SettingsTabViews,
): TemplateResult | typeof nothing {
    if (tabs.current === "board") {
        return boardSettingsTemplate(props);
    }
    return (tabs.current === "game" ? null : tabs[tabs.current]) ?? gameSettingsTemplate(props);
}

function panelTemplate(props: SettingsProps, tabs: SettingsTabViews): TemplateResult {
    return html`<div
        class="${BLOCK}__panel"
        id="settings-panel"
        role="region"
        aria-labelledby="settings-tab-${tabs.current}"
    >
        ${tabPanelContent(props, tabs)}
    </div>`;
}

function pageHeaderTemplate(): TemplateResult {
    return html`<div class="lobby-section-header">
        <h2>${settingsTitle()}</h2>
    </div>`;
}

function settingsTemplate(props: SettingsProps): TemplateResult {
    const { tabs } = props;
    return html`<section class="lobby-section ${BLOCK}">
        ${props.presentation === "page" ? pageHeaderTemplate() : nothing}
        ${SettingsTabs({ current: tabs.current, onSelect: tabs.onSelect, tabs: shownTabLabels(tabs) })}
        ${panelTemplate(props, tabs)}
    </section>`;
}

export function renderSettings(host: HTMLElement, props: SettingsProps): void {
    if (props.presentation === "page") {
        document.title = t("page.title.with_page", { page: t("nav.settings") });
    }
    render(settingsTemplate(props), host);
}
