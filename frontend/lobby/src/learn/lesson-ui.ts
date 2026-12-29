import { FlatTile } from "@ronin/shared/flat-tile";
import { formatNumber } from "@ronin/shared/format";
import { pageLocale } from "@ronin/shared/locale";
import { type TileFace, spokenTileName } from "@ronin/shared/tile-faces";
import {
    WIND_LETTERS,
    WIND_SCRIPT_LANGS,
    type WindScript,
    pageWindScript,
} from "@ronin/shared/winds";
import { type TemplateResult, html, nothing } from "lit-html";
import { keyed } from "lit-html/directives/keyed.js";
import { styleMap } from "lit-html/directives/style-map.js";

import { boardTemplate } from "@/learn/board-ui";
import { t } from "@/learn/i18n";
import { checkIcon, crossIcon } from "@/learn/icons-ui";
import {
    type ChooseStep,
    type DiscardRow,
    type ExploreStep,
    type HeldTiles,
    type LabeledGroups,
    type LabeledTile,
    type LabeledTiles,
    type LessonActions,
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
}

interface OpenRow {
    readonly called: readonly CalledGroup[];
    readonly isLastApart?: boolean;
}

const CLOSED_KAN_BACKS: ReadonlySet<number> = new Set([1, 2]);
const DISCARDS_IN_LINE = 6;
const GROUP_SIZE = 3;
const HAND_SIZE = 13;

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

function lessonLabels(): WindScript {
    return pageLocale() === "ru" ? "cyrillic" : pageWindScript();
}

function lessonTile(face: TileFace): TemplateResult {
    return FlatTile(face, lessonLabels());
}

function lessonTileButton(
    face: TileFace,
    press: () => void,
    state: TileButtonState,
): TemplateResult {
    return tileButton(face, press, { ...state, labels: lessonLabels() });
}

function isWholeHand({ called, tiles }: HeldTiles): boolean {
    return tiles.length + called.length * GROUP_SIZE >= HAND_SIZE;
}

function groupedTiles(
    groupSizes: readonly number[],
    tiles: readonly TemplateResult[],
): readonly TemplateResult[] {
    const groupOf = groupSizes.flatMap((size, group) => Array<number>(size).fill(group));
    return tiles.map((tile, index) => {
        const gaps = { "--lesson-gaps-before": String(groupOf[index] ?? 0) };
        return html`<span class="lesson-grouped-tile" style=${styleMap(gaps)}>${tile}</span>`;
    });
}

function calledTile(face: TileFace, index: number, { taken }: CalledGroup): TemplateResult {
    if (taken === null && CLOSED_KAN_BACKS.has(index)) {
        return html`<span class="tile tile--flat lesson-tile-back"></span>`;
    }
    return index === taken
        ? html`<span class="lesson-taken-tile">${lessonTile(face)}</span>`
        : lessonTile(face);
}

function calledGroupTemplate(group: CalledGroup): TemplateResult {
    const name = group.taken === null ? t("learn.closed_kan") : t("learn.called_group");
    return html`<div class="lesson-called-group" role="group" aria-label=${name}>
        ${group.faces.map((face, index) => calledTile(face, index, group))}
    </div>`;
}

function openRowTemplate(
    { called, isLastApart = false }: OpenRow,
    tiles: readonly TemplateResult[],
): TemplateResult {
    const calledTiles = called.reduce((count, { faces }) => count + faces.length, 0);
    const size = {
        "--lesson-called-groups": String(called.length),
        "--lesson-row-tiles": String(tiles.length + calledTiles),
    };
    return html`<div class="lesson-row" data-called style=${styleMap(size)}>
        ${
            tiles.length === 0
                ? nothing
                : html`<div class="lesson-line" ?data-last-apart=${isLastApart}>${tiles}</div>`
        }
        ${called.map(calledGroupTemplate)}
    </div>`;
}

function rowTemplate(
    { columns, groupSizes, isLastApart = false, isSplit = false }: Row,
    tiles: readonly TemplateResult[],
): TemplateResult {
    const size = {
        "--lesson-row-tiles": String(columns),
    };
    const isHand = columns >= HAND_SIZE;
    const isLong = !isHand && columns > (groupSizes === undefined ? 9 : 8);
    return html`<div
        class="lesson-row"
        ?data-hand=${isHand}
        ?data-long=${isLong}
        ?data-last-apart=${isLastApart}
        ?data-split=${isSplit}
        style=${styleMap(size)}
    >
        ${groupSizes === undefined ? tiles : groupedTiles(groupSizes, tiles)}
    </div>`;
}

function handTemplate(faces: readonly TileFace[], row: Omit<Row, "columns"> = {}): TemplateResult {
    return html`<div class="lesson-hand">
        ${rowTemplate({ ...row, columns: faces.length }, faces.map(lessonTile))}
    </div>`;
}

function labeledTilesTemplate({ faces, fadedCount = 0, label }: LabeledTiles): TemplateResult {
    const tiles = faces.map((face, at) =>
        at < fadedCount
            ? html`<span class="lesson-faded-tile">${lessonTile(face)}</span>`
            : lessonTile(face),
    );
    return html`<div>
        <span class="lesson-suit-label">${label}</span>
        ${rowTemplate({ columns: faces.length }, tiles)}
    </div>`;
}

function labeledGroupsTemplate({ called, label }: LabeledGroups): TemplateResult {
    return html`<div>
        <span class="lesson-suit-label">${label}</span>
        ${openRowTemplate({ called }, [])}
    </div>`;
}

function shownTilesTemplate({ shown }: ChooseStep | PickStep): TemplateResult | typeof nothing {
    return shown === undefined
        ? nothing
        : html`<div class="lesson-shown">${shown.map((tiles) =>
              "called" in tiles ? labeledGroupsTemplate(tiles) : labeledTilesTemplate(tiles),
          )}</div>`;
}

function offeredTemplate(
    { offered }: ChooseStep | PickStep,
    isTaken = false,
): TemplateResult | typeof nothing {
    return offered === undefined
        ? nothing
        : html`<div
              class="lesson-shown"
              ?data-taken=${isTaken}
              aria-hidden=${isTaken ? "true" : nothing}
          >
              ${labeledTilesTemplate({ faces: [offered.face], label: offered.label })}
          </div>`;
}

function ownHand(step: ChooseStep | PickStep): HeldTiles | undefined {
    if (step.kind === "choose") {
        return step.hand;
    }
    const { called, faces, hand, tapsDiscards = false } = step;
    const tiles = hand ?? (tapsDiscards ? undefined : faces);
    return tiles === undefined ? undefined : { called, tiles };
}

function hasTilesAbove({ board, discards, offered, shown }: ChooseStep | PickStep): boolean {
    return [board, discards, offered, shown].some((above) => above !== undefined);
}

function hasAnswerRow(step: ChooseStep | PickStep): boolean {
    if (step.kind === "choose" || step.tapsDiscards === true) {
        return false;
    }
    const { called, faces, hand } = step;
    return hand !== undefined || (hasTilesAbove(step) && !isWholeHand({ called, tiles: faces }));
}

function handLabel(step: ChooseStep | PickStep): TemplateResult | typeof nothing {
    const hand = ownHand(step);
    const isAlone = step.handLabel === undefined && !hasTilesAbove(step) && !hasAnswerRow(step);
    return isAlone || hand === undefined || !isWholeHand(hand)
        ? nothing
        : html`<span class="lesson-suit-label">${step.handLabel ?? t("learn.your_hand")}</span>`;
}

function answerRowLabel(step: PickStep): TemplateResult | typeof nothing {
    return hasAnswerRow(step)
        ? html`<span class="lesson-suit-label">${t("learn.answer_tiles")}</span>`
        : nothing;
}

function windTemplate(wind: TileFace): TemplateResult {
    const script = lessonLabels();
    const letter = WIND_LETTERS[script][Number(wind.charAt(0)) - 1];
    return html`<span
        class="lesson-seat-wind"
        role="img"
        aria-label=${spokenTileName(wind)}
        lang=${WIND_SCRIPT_LANGS[script]}
        >${letter}</span
    >`;
}

function scoresTemplate({ scores }: ChooseStep | PickStep): TemplateResult | typeof nothing {
    if (scores === undefined) {
        return nothing;
    }
    return html`<dl class="lesson-scores">
        ${scores.map(
            ({ score, seat, wind }, number) =>
                html`<div data-seat=${seat}>
                    <dt>
                        ${windTemplate(wind)}${seat === "you" ? t("learn.seat.you") : t("learn.seat.player", { number })}
                    </dt>
                    <dd>${score}</dd>
                </div>`,
        )}
    </dl>`;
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
    { called, groupSizes, tiles }: HeldTiles,
    { isSplit }: { readonly isSplit?: boolean } = {},
): TemplateResult {
    return called.length === 0
        ? handTemplate(tiles, { groupSizes, isSplit })
        : html`<div class="lesson-hand">
              ${openRowTemplate({ called }, tiles.map(lessonTile))}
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

function shownDiscards({ discards = [] }: ChooseStep | PickStep): readonly TemplateResult[] {
    return discards.map((row) => discardsTemplate(row, row.faces.map(lessonTile)));
}

function handWithLastTile({ called, tiles }: HeldTiles, lastTile: LabeledTile): TemplateResult {
    const shown = [
        ...tiles.map(lessonTile),
        html`<span class="lesson-last-tile">
            ${lessonTile(lastTile.face)}<span class="lesson-last-tile-label">${lastTile.label}</span>
        </span>`,
    ];
    return html`<div class="lesson-hand">
        ${
            called.length === 0
                ? rowTemplate({ columns: shown.length, isLastApart: true }, shown)
                : openRowTemplate({ called, isLastApart: true }, shown)
        }
    </div>`;
}

function offerTemplate(step: ChooseStep, visit: StepVisit): TemplateResult | typeof nothing {
    const { hand, lastTile, options } = step;
    if (hand === undefined) {
        return nothing;
    }
    const outcomes = options.map(({ leadsTo }) => leadsTo);
    const chosen = visit.tapped === null ? undefined : outcomes[visit.tapped];
    const asked =
        lastTile === undefined
            ? heldTemplate(hand, { isSplit: isAnswered(visit) })
            : handWithLastTile(hand, lastTile);
    return html`${offeredTemplate(step, chosen !== undefined)}${handLabel(step)}
        <div class="lesson-offer">
            <div ?data-hidden=${chosen !== undefined}>${asked}</div>
            ${outcomes.map((held) =>
                held === undefined
                    ? nothing
                    : html`<div ?data-hidden=${held !== chosen}>${heldTemplate(held)}</div>`,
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
    const { called, discards, faces, groupSizes, hand, isLastDrawn, lastTile } = step;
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
        const held = { called, tiles: hand };
        if (lastTile !== undefined) {
            return handWithLastTile(held, lastTile);
        }
        return called.length > 0 ? heldTemplate(held) : handTemplate(hand, split);
    }
    if (step.tapsDiscards === true && discards !== undefined) {
        return html`${discards.map((row) => discardsTemplate(row, buttons))}${offeredTemplate(step)}${handLabel(step)}${shownHand()}`;
    }
    if (hand === undefined && called.length > 0) {
        const row = { called, isLastApart: isLastDrawn };
        return html`${shownDiscards(step)}${handLabel(step)}${openRowTemplate(row, buttons)}`;
    }
    const isOthersHand = step.handLabel !== undefined;
    const labeledHand = hand === undefined ? nothing : html`${handLabel(step)}${shownHand()}`;
    return html`${isOthersHand ? labeledHand : nothing}
    ${shownDiscards(step)}${offeredTemplate(step)}${answerRowLabel(step)}
    ${hand === undefined ? handLabel(step) : nothing}
    ${rowTemplate(
        {
            columns: faces.length,
            isLastApart: isLastDrawn,
            ...(hand === undefined && split),
        },
        buttons,
    )}
    ${isOthersHand ? nothing : labeledHand}`;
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
            ${isTask(step) && step.board !== undefined ? boardTemplate(step.board, isAnswered(visit), windTemplate) : nothing}
            ${isTask(step) ? html`${shownTilesTemplate(step)}${scoresTemplate(step)}${tableTemplate(step)}` : nothing}
            ${tilesTemplate(visit, actions)}
        </div>
        <div class="lesson-bar" ?data-in-place=${isTask(step)}>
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
            <span class="lesson-name">${t(played.lesson.title)}</span>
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
