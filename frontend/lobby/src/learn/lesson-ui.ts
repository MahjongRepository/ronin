import { FlatTile } from "@ronin/shared/flat-tile";
import { formatNumber } from "@ronin/shared/format";
import { type TileFace, spokenTileName } from "@ronin/shared/tile-faces";
import { pageWindScript } from "@ronin/shared/winds";
import { type TemplateResult, html, nothing } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";
import { styleMap } from "lit-html/directives/style-map.js";

import { t } from "@/learn/i18n";
import { checkIcon, crossIcon } from "@/learn/icons-ui";
import {
    type ChooseStep,
    type DiscardRow,
    type ExploreStep,
    type HeldTiles,
    type LastTile,
    type LessonActions,
    type LessonStep,
    type PickStep,
    type ShowStep,
    type StepVisit,
    awaitsAnswer,
    isAnswered,
    isTask,
    tappedPart,
} from "@/learn/lesson-state";
import { type LessonPlace, outcomeTemplate, recapTemplate } from "@/learn/recap-ui";
import { coursePath } from "@/learn/state";
import { type CalledGroup } from "@/learn/tile-notation";
import { barTemplate } from "@/progress-bar";
import { type TileButtonState, tileButton } from "@/tiles";

type Mark = "right" | "wrong";

interface Feedback {
    readonly text: string;
    readonly tone: Mark | "named";
}

interface ItemState {
    readonly mark: Mark | null;
    readonly pressed: boolean;
}

interface Row {
    readonly columns: number;
    readonly groupSizes?: readonly number[];
    readonly isLastApart?: boolean;
    readonly isSplit?: boolean;
    readonly wrap?: number;
}

interface OpenRow {
    readonly called: readonly CalledGroup[];
    readonly isLastApart?: boolean;
    readonly mostCalled?: number;
    readonly wrap?: number;
}

const DISCARDS_IN_LINE = 6;

const MARK_ICONS: Readonly<Record<Mark, () => TemplateResult>> = {
    right: checkIcon,
    wrong: crossIcon,
};

function namesFeedback({ rows }: ExploreStep): readonly Feedback[] {
    return rows.flatMap(({ faces, named }) =>
        faces.map((face) => ({
            text: named.replace("{tile}", spokenTileName(face)),
            tone: "named" as const,
        })),
    );
}

function taskFeedback(step: ChooseStep | PickStep, visit: StepVisit): Feedback | null {
    if (isAnswered(visit)) {
        return { text: step.done, tone: "right" };
    }
    const part = tappedPart(step, visit.tapped);
    if (part !== null) {
        return { text: part.reason, tone: "wrong" };
    }
    return visit.tapped === null ? null : { text: t("learn.pick_the_rest"), tone: "right" };
}

function shownFeedback(visit: StepVisit): Feedback | null {
    const { step, tapped } = visit;
    if (step.kind === "explore") {
        return namesFeedback(step).find((_name, tile) => tile === tapped) ?? null;
    }
    return isTask(step) ? taskFeedback(step, visit) : null;
}

function possibleFeedback({ step }: StepVisit): readonly Feedback[] {
    if (step.kind === "explore") {
        return namesFeedback(step);
    }
    if (!isTask(step)) {
        return [];
    }
    return [
        { text: t("learn.pick_the_rest"), tone: "right" },
        { text: step.done, tone: "right" },
        ...step.parts.map(({ reason }) => ({ text: reason, tone: "wrong" }) as const),
    ];
}

function feedbackBody({ text, tone }: Feedback): TemplateResult {
    return html`${tone === "named" ? nothing : MARK_ICONS[tone]()}<span>${text}</span>`;
}

function feedbackTemplate(visit: StepVisit): TemplateResult {
    const shown = shownFeedback(visit);
    return html`<div class="lesson-feedback">
        ${possibleFeedback(visit).map(
            (feedback) =>
                html`<div class="lesson-feedback-room" aria-hidden="true">
                    ${feedbackBody(feedback)}
                </div>`,
        )}
        <div role="status" data-tone=${shown?.tone ?? nothing}>
            ${shown === null ? nothing : keyed(visit.tapped, feedbackBody(shown))}
        </div>
    </div>`;
}

function lessonTile(face: TileFace): TemplateResult {
    return FlatTile(face, pageWindScript());
}

function lessonTileButton(
    face: TileFace,
    press: () => void,
    state: TileButtonState,
): TemplateResult {
    return tileButton(face, press, { ...state, labels: pageWindScript() });
}

function groupedTiles(
    groupSizes: readonly number[],
    wrap: number,
    tiles: readonly TemplateResult[],
): readonly TemplateResult[] {
    const groupOf = groupSizes.flatMap((size, group) => Array<number>(size).fill(group));
    return tiles.map((tile, index) => {
        const group = groupOf[index] ?? 0;
        const lineStart = index < wrap ? 0 : (groupOf[wrap] ?? 0);
        const gaps = {
            "--lesson-gaps-before": String(group),
            "--lesson-line-gaps-before": String(group - lineStart),
        };
        return html`<span class="lesson-grouped-tile" style=${styleMap(gaps)}>${tile}</span>`;
    });
}

function calledGroupTemplate({ faces, taken }: CalledGroup): TemplateResult {
    return html`<div class="lesson-called-group" role="group" aria-label=${t("learn.called_group")}>
        ${faces.map((face, index) =>
            index === taken
                ? html`<span class="lesson-taken-tile">${lessonTile(face)}</span>`
                : lessonTile(face),
        )}
    </div>`;
}

function openRowTemplate(
    { called, isLastApart = false, mostCalled = called.length, wrap = 8 }: OpenRow,
    tiles: readonly TemplateResult[],
): TemplateResult {
    const lines = [tiles.slice(0, wrap), tiles.slice(wrap)].filter(({ length }) => length > 0);
    const calledTiles = called.reduce((count, { faces }) => count + faces.length, 0);
    const size = {
        "--lesson-called-groups": String(mostCalled),
        "--lesson-row-tiles": String(tiles.length + calledTiles),
    };
    return html`<div class="lesson-row" data-called style=${styleMap(size)}>
        ${lines.map(
            (line, index) =>
                html`<div
                    class="lesson-line"
                    ?data-last-apart=${isLastApart && index === lines.length - 1}
                >
                    ${line}
                </div>`,
        )}
        ${called.map(calledGroupTemplate)}
    </div>`;
}

function rowTemplate(
    { columns, groupSizes, isLastApart = false, isSplit = false, wrap = 8 }: Row,
    tiles: readonly TemplateResult[],
): TemplateResult {
    const isLong = columns > (groupSizes === undefined ? 9 : 8);
    return html`<div
        class="lesson-row"
        ?data-long=${isLong}
        ?data-last-apart=${isLastApart}
        ?data-split=${isSplit}
        style=${styleMap({ "--lesson-row-tiles": String(columns), "--lesson-row-wrap": String(wrap) })}
    >
        ${groupSizes === undefined ? tiles : groupedTiles(groupSizes, isLong ? wrap : columns, tiles)}
    </div>`;
}

function handTemplate(faces: readonly TileFace[], row: Omit<Row, "columns"> = {}): TemplateResult {
    return html`<div class="lesson-hand">
        ${rowTemplate({ ...row, columns: faces.length }, faces.map(lessonTile))}
    </div>`;
}

function shownTilesTemplate({
    shown = [],
}: ChooseStep | PickStep): TemplateResult | typeof nothing {
    return shown.length === 0
        ? nothing
        : html`<div class="lesson-shown">
              ${shown.map(
                  ({ faces, label }) =>
                      html`<div>
                          <span class="lesson-suit-label">${label}</span>
                          ${rowTemplate({ columns: faces.length }, faces.map(lessonTile))}
                      </div>`,
              )}
          </div>`;
}

function tableTemplate({ table }: ChooseStep | PickStep): TemplateResult | typeof nothing {
    return table === undefined
        ? nothing
        : html`<dl class="lesson-table">
              ${table.map(
                  ({ heading, value }) =>
                      html`<div>
                          <dt>${heading}</dt>
                          <dd>${value}</dd>
                      </div>`,
              )}
          </dl>`;
}

function heldTemplate(
    { called, groupSizes, tiles, wrap }: HeldTiles,
    { isSplit, mostCalled }: { readonly isSplit?: boolean; readonly mostCalled?: number } = {},
): TemplateResult {
    return called.length === 0
        ? handTemplate(tiles, { groupSizes, isSplit, wrap })
        : html`<div class="lesson-hand">
              ${openRowTemplate({ called, mostCalled, wrap }, tiles.map(lessonTile))}
          </div>`;
}

function discardsTemplate(
    { label, riichi }: DiscardRow,
    tiles: readonly TemplateResult[],
): TemplateResult {
    const discards = tiles.map(
        (tile, order) =>
            html`<span class="lesson-discard" ?data-riichi=${order === riichi}>${tile}</span>`,
    );
    const lines = Array.from({ length: Math.ceil(tiles.length / DISCARDS_IN_LINE) }, (_line, at) =>
        discards.slice(at * DISCARDS_IN_LINE, (at + 1) * DISCARDS_IN_LINE),
    );
    return html`<div class="lesson-discards">
        <span class="lesson-suit-label">${label}</span>
        ${lines.map((line) => html`<div class="lesson-discard-line">${line}</div>`)}
    </div>`;
}

function shownDiscards({ discards }: ChooseStep | PickStep): TemplateResult | typeof nothing {
    return discards === undefined
        ? nothing
        : discardsTemplate(discards, discards.faces.map(lessonTile));
}

function handWithLastTile(
    { called, tiles, wrap }: HeldTiles,
    lastTile: LastTile,
    mostCalled = called.length,
): TemplateResult {
    const shown = [
        ...tiles.map(lessonTile),
        html`<span class="lesson-last-tile">
            ${lessonTile(lastTile.face)}<span class="lesson-last-tile-label">${lastTile.label}</span>
        </span>`,
    ];
    return html`<div class="lesson-hand">
        ${
            mostCalled === 0
                ? rowTemplate({ columns: shown.length, isLastApart: true, wrap }, shown)
                : openRowTemplate({ called, isLastApart: true, mostCalled, wrap }, shown)
        }
    </div>`;
}

function offerTemplate(
    { hand, lastTile, options }: ChooseStep,
    visit: StepVisit,
): TemplateResult | typeof nothing {
    if (hand === undefined) {
        return nothing;
    }
    if (lastTile === undefined) {
        return heldTemplate(hand, { isSplit: isAnswered(visit) });
    }
    const outcomes = options.map(({ leadsTo }) => leadsTo);
    const mostCalled = Math.max(...[hand, ...outcomes].map((held) => held?.called.length ?? 0));
    const chosen = visit.tapped === null ? undefined : outcomes[visit.tapped];
    return html`<div class="lesson-offer">
        <div ?data-hidden=${chosen !== undefined}>${handWithLastTile(hand, lastTile, mostCalled)}</div>
        ${outcomes.map((held) =>
            held === undefined
                ? nothing
                : html`<div ?data-hidden=${held !== chosen}>${heldTemplate(held, { mostCalled })}</div>`,
        )}
    </div>`;
}

function exploreTemplate(
    { rows }: ExploreStep,
    tapped: number | null,
    { tap }: LessonActions,
): TemplateResult {
    const columns = Math.max(...rows.map(({ faces }) => faces.length));
    const tiles = rows.flatMap((row) => row.faces.map((face) => ({ face, row })));
    function rowTiles(shown: ExploreStep["rows"][number]): readonly TemplateResult[] {
        return tiles.flatMap(({ face, row }, tile) =>
            row === shown
                ? [
                      lessonTileButton(
                          face,
                          () => {
                              tap(tile);
                          },
                          { pressed: tile === tapped },
                      ),
                  ]
                : [],
        );
    }
    return html`${rows.map(
        (row) =>
            html`<div class="lesson-suit">
                <span class="lesson-suit-label">${row.label}</span>
                ${rowTemplate({ columns }, rowTiles(row))}
            </div>`,
    )}`;
}

function itemState(step: ChooseStep | PickStep, visit: StepVisit, item: number): ItemState {
    const lit = tappedPart(step, visit.tapped)?.items ?? [];
    const pressed = visit.picked.includes(item);
    const wrong = lit.includes(item) ? "wrong" : null;
    return { mark: pressed ? "right" : wrong, pressed };
}

function pickTemplate(step: PickStep, visit: StepVisit, { tap }: LessonActions): TemplateResult {
    const {
        called,
        discards,
        faces,
        facesWrap,
        groupSizes,
        hand,
        handWrap,
        isLastDrawn,
        lastTile,
    } = step;
    const split = { groupSizes, isSplit: isAnswered(visit) };
    const buttons = faces.map((face, tile) =>
        lessonTileButton(
            face,
            () => {
                tap(tile);
            },
            itemState(step, visit, tile),
        ),
    );
    function shownHand(): TemplateResult | typeof nothing {
        if (hand === undefined) {
            return nothing;
        }
        const held = { called, tiles: hand, wrap: handWrap };
        if (lastTile !== undefined) {
            return handWithLastTile(held, lastTile);
        }
        return called.length > 0
            ? heldTemplate(held)
            : handTemplate(hand, { ...split, wrap: handWrap });
    }
    if (step.tapsDiscards === true && discards !== undefined) {
        return html`${discardsTemplate(discards, buttons)}${shownHand()}`;
    }
    if (hand === undefined && called.length > 0) {
        const row = { called, isLastApart: isLastDrawn, wrap: facesWrap };
        return html`${shownDiscards(step)}${openRowTemplate(row, buttons)}`;
    }
    return html`${shownDiscards(step)}${shownHand()}
    ${rowTemplate(
        {
            columns: faces.length,
            isLastApart: isLastDrawn,
            wrap: facesWrap,
            ...(hand === undefined && split),
        },
        buttons,
    )}`;
}

function chooseTemplate(
    step: ChooseStep,
    visit: StepVisit,
    { tap }: LessonActions,
): TemplateResult {
    function optionButton(
        { label }: ChooseStep["options"][number],
        option: number,
    ): TemplateResult {
        const { mark, pressed } = itemState(step, visit, option);
        return html`<button
            type="button"
            class="lesson-option"
            data-mark=${mark ?? nothing}
            aria-pressed=${String(pressed)}
            @click=${() => {
                tap(option);
            }}
        >
            ${mark === null ? nothing : MARK_ICONS[mark]()}${label}
        </button>`;
    }
    return html`${shownDiscards(step)}${offerTemplate(step, visit)}
        <div class="lesson-options" ?data-last-tile-above=${step.lastTile !== undefined}>${step.options.map(optionButton)}</div>`;
}

function showTemplate({ hands }: ShowStep): TemplateResult {
    return html`${hands.map(
        ({ about, hand, name }) =>
            html`<div class="lesson-special">
                <h2>${name}</h2>
                <p>${about}</p>
                ${heldTemplate(hand)}
            </div>`,
    )}`;
}

function tilesTemplate(visit: StepVisit, actions: LessonActions): TemplateResult {
    const { step, tapped } = visit;
    switch (step.kind) {
        case "choose": {
            return chooseTemplate(step, visit, actions);
        }
        case "explore": {
            return exploreTemplate(step, tapped, actions);
        }
        case "pick": {
            return pickTemplate(step, visit, actions);
        }
        case "show": {
            return showTemplate(step);
        }
    }
}

function moveButton(label: string, className: string, move: (() => void) | null): TemplateResult {
    return html`<button
        type="button"
        class=${className}
        aria-disabled=${move === null ? "true" : nothing}
        @click=${move ?? nothing}
    >
        ${label}
    </button>`;
}

function hasShownTiles(step: LessonStep): boolean {
    return (
        step.kind === "choose" ||
        (step.kind === "pick" &&
            [step.hand, step.discards, step.shown].some((tiles) => tiles !== undefined))
    );
}

function stepTemplate(visit: StepVisit, current: number, actions: LessonActions): TemplateResult {
    const { step } = visit;
    function moveTo(target: number): () => void {
        return () => {
            actions.goTo(target);
        };
    }
    return html`<p class="lesson-text">${step.text}</p>
        ${step.note === undefined ? nothing : html`<p class="lesson-note">${step.note}</p>`}
        <div class="lesson-tiles">
            ${isTask(step) ? html`${shownTilesTemplate(step)}${tableTemplate(step)}` : nothing}
            ${tilesTemplate(visit, actions)}
        </div>
        <div class="lesson-bar" ?data-in-place=${hasShownTiles(step)}>
            ${step.kind === "show" ? nothing : feedbackTemplate(visit)}
            <div class="lesson-moves">
                ${moveButton(
                    t("learn.previous_step"),
                    "lesson-back",
                    current === 1 ? null : moveTo(current - 1),
                )}
                ${
                    awaitsAnswer(visit)
                        ? moveButton(t("learn.skip_step"), "lesson-skip", moveTo(current + 1))
                        : moveButton(t("learn.next_step"), "", moveTo(current + 1))
                }
            </div>
        </div>`;
}

export function lessonTemplate(place: LessonPlace, actions: LessonActions): TemplateResult {
    const { course, played } = place;
    const { step: current, visits } = played.state;
    const visit = visits[current - 1];
    const total = visits.length;
    return html`<section
        class="lobby-section learn-page lesson"
        aria-label=${t(played.lesson.title)}
    >
        <div class="lesson-place">
            <a class="learn-back" href=${coursePath(course)}>${t(course.title)}</a>
            ${
                visit === undefined
                    ? nothing
                    : html`<span class="lesson-count"
                          >${formatNumber(current)} / ${formatNumber(total)}</span
                      >`
            }
        </div>
        ${barTemplate(current, total)}
        ${visit === undefined ? outcomeTemplate(place, actions) : nothing}
        <h1 tabindex="-1" aria-live="polite">${visit?.step.title ?? t("learn.recap.title")}</h1>
        ${
            visit === undefined
                ? recapTemplate(place, actions)
                : stepTemplate(visit, current, actions)
        }
    </section>`;
}
