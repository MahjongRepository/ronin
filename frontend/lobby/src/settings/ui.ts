import { type Locale } from "@ronin/shared/locale";
import {
    AnimationsRow,
    InputRows,
    type InputRowsProps,
    KeepAutoWinRow,
    LanguageRow,
    SoundRow,
    StickersRow,
    type SwitchRowProps,
} from "@ronin/shared/settings-rows";
import { type TemplateResult, html, nothing, render } from "lit-html";

import { type MessageKey, t } from "@/i18n";

export const SETTINGS_TABS = ["game", "board", "dorm", "api"] as const;

export type SettingsTab = (typeof SETTINGS_TABS)[number];

export type SettingsPresentation = "page" | "dialog";

export interface SettingsTabs {
    readonly api: TemplateResult | typeof nothing | null;
    readonly current: SettingsTab;
    readonly dorm: TemplateResult | null;
    readonly onSelect: (tab: SettingsTab) => void;
}

export interface SettingsProps {
    readonly tabs: SettingsTabs;
    readonly animations: SwitchRowProps;
    readonly input: InputRowsProps;
    readonly keepAutoWin: SwitchRowProps;
    readonly onLanguage: (locale: Locale) => void;
    readonly presentation: SettingsPresentation;
    readonly sound: SwitchRowProps;
    readonly stickers: SwitchRowProps;
}

const BLOCK = "settings-page";

const TAB_LABELS: Record<SettingsTab, MessageKey> = {
    api: "settings.tab.api",
    board: "settings.tab.board",
    dorm: "settings.tab.dorm",
    game: "settings.tab.game",
};

function gameSettingsTemplate(props: SettingsProps): TemplateResult {
    return html`<div class="${BLOCK}__list">
        ${SoundRow(BLOCK, props.sound)} ${AnimationsRow(BLOCK, props.animations)}
        ${StickersRow(BLOCK, props.stickers)} ${KeepAutoWinRow(BLOCK, props.keepAutoWin)}
        ${InputRows(BLOCK, props.input)} ${LanguageRow(BLOCK, props.onLanguage)}
    </div>`;
}

function boardSettingsTemplate(presentation: SettingsPresentation): TemplateResult {
    const opensApart = presentation === "dialog";
    return html`<div class="${BLOCK}__board">
        <p>${t("settings.board.intro")}</p>
        <a
            role="button"
            href="/play/board"
            target=${opensApart ? "_blank" : nothing}
            rel=${opensApart ? "noopener" : nothing}
            >${t("settings.board.customize")}</a
        >
    </div>`;
}

function tabPanelContent(
    props: SettingsProps,
    tabs: SettingsTabs,
): TemplateResult | typeof nothing {
    if (tabs.current === "board") {
        return boardSettingsTemplate(props.presentation);
    }
    return (tabs.current === "game" ? null : tabs[tabs.current]) ?? gameSettingsTemplate(props);
}

function tabsTemplate(tabs: SettingsTabs): TemplateResult {
    return html`<div class="lobby-tabs ${BLOCK}__tabs" role="tablist">
        ${SETTINGS_TABS.filter(
            (tab) => (tab !== "dorm" && tab !== "api") || tabs[tab] !== null,
        ).map(
            (tab) =>
                html`<button
                    type="button"
                    role="tab"
                    id="settings-tab-${tab}"
                    aria-controls="settings-panel"
                    aria-selected=${tab === tabs.current ? "true" : "false"}
                    @click=${() => tabs.onSelect(tab)}
                >
                    ${t(TAB_LABELS[tab])}
                </button>`,
        )}
    </div>`;
}

function panelTemplate(props: SettingsProps, tabs: SettingsTabs): TemplateResult {
    return html`<div
        class="${BLOCK}__panel"
        id="settings-panel"
        role="tabpanel"
        aria-labelledby="settings-tab-${tabs.current}"
    >
        ${tabPanelContent(props, tabs)}
    </div>`;
}

function pageHeaderTemplate(): TemplateResult {
    return html`<div class="lobby-section-header">
        <h2>${t("settings.title")}</h2>
    </div>`;
}

function settingsTemplate(props: SettingsProps): TemplateResult {
    const { tabs } = props;
    return html`<section class="lobby-section ${BLOCK}">
        ${props.presentation === "page" ? pageHeaderTemplate() : nothing}
        ${tabsTemplate(tabs)} ${panelTemplate(props, tabs)}
    </section>`;
}

export function renderSettings(host: HTMLElement, props: SettingsProps): void {
    if (props.presentation === "page") {
        document.title = t("page.title.with_page", { page: t("nav.settings") });
    }
    render(settingsTemplate(props), host);
}
