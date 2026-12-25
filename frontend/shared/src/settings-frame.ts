import { type TemplateResult, html, nothing } from "lit-html";

import { t } from "./shared-i18n";

interface SettingsHeaderProps {
    readonly titleId?: string;
    readonly status?: TemplateResult;
    readonly onClose: (event: MouseEvent) => void;
}

export interface SettingsTabLabel<Tab extends string> {
    readonly tab: Tab;
    readonly label: string;
}

interface SettingsTabsProps<Tab extends string> {
    readonly tabs: readonly SettingsTabLabel<Tab>[];
    readonly current: Tab;
    readonly onSelect: (tab: Tab) => void;
}

export function CloseIcon(): TemplateResult {
    return html`<svg
        viewBox="0 0 16 16"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
    >
        <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
    </svg>`;
}

export function settingsTitle(): string {
    return t("settings.title");
}

export function SettingsHeader({ onClose, status, titleId }: SettingsHeaderProps): TemplateResult {
    return html`<header class="settings-header">
        <h2 id=${titleId ?? nothing}>${settingsTitle()}</h2>
        ${status ?? nothing}
        <button
            type="button"
            class="settings-header__close"
            aria-label=${t("settings.close")}
            @click=${onClose}
        >
            ${CloseIcon()}
        </button>
    </header>`;
}

export function sharedTabLabels(): readonly SettingsTabLabel<"game" | "board">[] {
    return [
        { label: t("settings.tab.game"), tab: "game" },
        { label: t("settings.tab.board"), tab: "board" },
    ];
}

export function SettingsTabs<Tab extends string>({
    current,
    onSelect,
    tabs,
}: SettingsTabsProps<Tab>): TemplateResult {
    return html`<div class="settings-tabs" role="group" aria-label=${settingsTitle()}>
        ${tabs.map(
            ({ label, tab }) => html`<button
                type="button"
                class="settings-tabs__tab"
                id="settings-tab-${tab}"
                data-tab=${tab}
                aria-pressed=${String(tab === current)}
                @click=${() => onSelect(tab)}
            >${label}</button>`,
        )}
    </div>`;
}
