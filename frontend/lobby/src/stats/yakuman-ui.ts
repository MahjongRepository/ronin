import { yakuName } from "@ronin/shared/yaku-names";
import { type TemplateResult, html } from "lit-html";

import { pageFailedView } from "@/app/page-failed";
import { type GameMode } from "@/game-modes";
import { formatDateTime, formatList, t } from "@/i18n";
import { listLoadingTemplate } from "@/list-loading";
import { playerStatsPath } from "@/stats/state";
import { type ListFilterActions, listTools, renderStatsPage, sectionsNav } from "@/stats/ui";
import { type YakumanListState, type YakumanWin, shownWins } from "@/stats/yakuman-state";

const LOADING_ROWS = 4;

function winName({ yaku }: YakumanWin): string {
    return yaku.length === 0 ? t("stats.yakuman.kazoe") : formatList(yaku.map(yakuName));
}

function winTemplate(win: YakumanWin, index: number, mode: GameMode): TemplateResult {
    const id = `yakuman-${String(index)}`;
    return html`<li>
        <span class="stats-yakuman-name" id="${id}-name">${winName(win)}</span>
        <a class="stats-yakuman-player" id="${id}-player" href=${playerStatsPath(win.username, mode)}
            >${win.username}</a
        >
        <time class="stats-yakuman-time" datetime=${win.startedAt.toISOString()}
            >${formatDateTime(win.startedAt)}</time
        >
        <a
            class="stats-yakuman-replay"
            id="${id}-replay"
            href=${win.replayUrl}
            aria-labelledby="${id}-replay ${id}-name ${id}-player"
            >${t("history.view_replay")}</a
        >
    </li>`;
}

function winsTemplate(wins: readonly YakumanWin[], state: YakumanListState): TemplateResult {
    const shown = shownWins(wins, state);
    return shown.length === 0
        ? html`<p class="lobby-muted">${t("stats.yakuman.empty")}</p>`
        : html`<ol class="stats-yakuman">
              ${shown.map((win, index) => winTemplate(win, index, state.mode))}
          </ol>`;
}

function listTemplate(state: YakumanListState, actions: ListFilterActions): TemplateResult {
    if (state.loadFailed) {
        return pageFailedView();
    }
    return html`${sectionsNav("yakuman", state.mode)}
        <section class="lobby-section stats-category">
            ${listTools(state, actions)}
            ${
                state.wins === null
                    ? listLoadingTemplate("rows", LOADING_ROWS)
                    : winsTemplate(state.wins, state)
            }
        </section>`;
}

export function renderYakumanList(
    host: HTMLElement,
    state: YakumanListState,
    actions: ListFilterActions,
): void {
    renderStatsPage(host, t("stats.tab.yakuman"), listTemplate(state, actions));
}
