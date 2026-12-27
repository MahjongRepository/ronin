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
    type ExploreStep,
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
import { barTemplate } from "@/progress-bar";
import { type TileButtonState, tileButton } from "@/tiles";

type Mark = "right" | "wrong";

interface Feedback {
    readonly text: string;
    readonly tone: Mark | "named";
}

interface ItemState {
    readonly answered: boolean;
    readonly mark: Mark | null;
    readonly pressed: boolean;
}

interface Row {
    readonly columns: number;
    readonly isLastApart?: boolean;
    readonly wrap?: number;
}

const MARK_ICONS: Readonly<Record<Mark, () => TemplateResult>> = {
    right: checkIcon,
    wrong: crossIcon,
};

function namesFeedback({ rows }: ExploreStep): readonly Feedback[] {
    return rows.flatMap(({ faces, named }) =>
        faces.map((face) => ({
            text: t(named, { tile: spokenTileName(face) }),
            tone: "named" as const,
        })),
    );
}

function taskFeedback(step: ChooseStep | PickStep, visit: StepVisit): Feedback | null {
    if (isAnswered(visit)) {
        return { text: t(step.done), tone: "right" };
    }
    const part = tappedPart(step, visit.tapped);
    if (part !== null) {
        return { text: t(part.reason), tone: "wrong" };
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
        { text: t(step.done), tone: "right" },
        ...step.parts.map(({ reason }) => ({ text: t(reason), tone: "wrong" }) as const),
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

function rowTemplate(
    { columns, isLastApart = false, wrap = 8 }: Row,
    tiles: readonly TemplateResult[],
): TemplateResult {
    return html`<div
        class="lesson-row"
        ?data-long=${columns > 9}
        ?data-last-apart=${isLastApart}
        style=${styleMap({ "--lesson-row-tiles": String(columns), "--lesson-row-wrap": String(wrap) })}
    >
        ${tiles}
    </div>`;
}

function handTemplate(faces: readonly TileFace[], wrap?: number): TemplateResult {
    return html`<div class="lesson-hand">
        ${rowTemplate({ columns: faces.length, wrap }, faces.map(lessonTile))}
    </div>`;
}

function handWithLastTile({ hand, lastTile }: ChooseStep): TemplateResult {
    const last = html`<span class="lesson-last-tile">
        ${lessonTile(lastTile.face)}<span class="lesson-last-tile-label">${t(lastTile.label)}</span>
    </span>`;
    return html`<div class="lesson-hand">
        ${rowTemplate({ columns: hand.length + 1, isLastApart: true }, [
            ...hand.map(lessonTile),
            last,
        ])}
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
                <span class="lesson-suit-label">${t(row.label)}</span>
                ${rowTemplate({ columns }, rowTiles(row))}
            </div>`,
    )}`;
}

function itemState(step: ChooseStep | PickStep, visit: StepVisit, item: number): ItemState {
    const answered = isAnswered(visit);
    const lit = answered ? [] : (tappedPart(step, visit.tapped)?.items ?? []);
    const pressed = visit.picked.includes(item);
    const wrong = lit.includes(item) ? "wrong" : null;
    return { answered, mark: pressed ? "right" : wrong, pressed };
}

function pickTemplate(step: PickStep, visit: StepVisit, { tap }: LessonActions): TemplateResult {
    const { faces, facesWrap, hand, handWrap, isLastDrawn } = step;
    return html`${hand === undefined ? nothing : handTemplate(hand, handWrap)}
    ${rowTemplate(
        { columns: faces.length, isLastApart: isLastDrawn, wrap: facesWrap },
        faces.map((face, tile) =>
            lessonTileButton(
                face,
                () => {
                    tap(tile);
                },
                itemState(step, visit, tile),
            ),
        ),
    )}`;
}

function chooseTemplate(
    step: ChooseStep,
    visit: StepVisit,
    { tap }: LessonActions,
): TemplateResult {
    function optionButton(label: ChooseStep["options"][number], option: number): TemplateResult {
        const { answered, mark, pressed } = itemState(step, visit, option);
        return html`<button
            type="button"
            class="lesson-option"
            data-mark=${mark ?? nothing}
            aria-pressed=${String(pressed)}
            aria-disabled=${answered ? "true" : nothing}
            @click=${() => {
                tap(option);
            }}
        >
            ${mark === null ? nothing : MARK_ICONS[mark]()}${t(label)}
        </button>`;
    }
    return html`${handWithLastTile(step)}
        <div class="lesson-options">${step.options.map(optionButton)}</div>`;
}

function showTemplate({ hands }: ShowStep): TemplateResult {
    return html`${hands.map(
        ({ about, faces, name }) =>
            html`<div class="lesson-special">
                <h2>${t(name)}</h2>
                <p>${t(about)}</p>
                ${handTemplate(faces)}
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
    return html`<p class="lesson-text">${t(step.text)}</p>
        ${step.note === undefined ? nothing : html`<p class="lesson-note">${t(step.note)}</p>`}
        <div class="lesson-tiles">${tilesTemplate(visit, actions)}</div>
        <div class="lesson-bar" ?data-in-place=${step.kind === "choose"}>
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
        <h1 tabindex="-1" aria-live="polite">${t(visit?.step.title ?? "learn.recap.title")}</h1>
        ${
            visit === undefined
                ? recapTemplate(place, actions)
                : stepTemplate(visit, current, actions)
        }
    </section>`;
}
