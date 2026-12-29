import { type TileFace } from "@ronin/shared/tile-faces";

import { type CalledGroup } from "@/learn/tile-notation";

export interface StepTexts {
    readonly note?: string;
    readonly text: string;
    readonly title: string;
}

export interface ExploreRow {
    readonly faces: readonly TileFace[];
    readonly label: string;
    readonly named: string;
}

export interface ExploreStep extends StepTexts {
    readonly kind: "explore";
    readonly rows: readonly ExploreRow[];
}

export interface WrongPart {
    readonly items: readonly number[];
    readonly reason: string;
}

export interface LabeledTile {
    readonly face: TileFace;
    readonly label: string;
}

export interface DiscardRow {
    readonly faces: readonly TileFace[];
    readonly label: string;
    readonly riichi: number | null;
}

export interface LabeledTiles {
    readonly faces: readonly TileFace[];
    readonly fadedCount?: number;
    readonly label: string;
}

export interface LabeledGroups {
    readonly called: readonly CalledGroup[];
    readonly label: string;
}

export const SEATS = ["you", "right", "across", "left"] as const;

export interface SeatScore {
    readonly score: string;
    readonly seat: (typeof SEATS)[number];
    readonly wind: TileFace;
}

export type BoardShot = "plain" | "winds";

export interface TableColumn {
    readonly heading: string;
    readonly value: string;
}

interface TaskTexts extends StepTexts {
    readonly answers: readonly number[];
    readonly board?: BoardShot;
    readonly discards?: readonly DiscardRow[];
    readonly done: string;
    readonly handLabel?: string;
    readonly isClosing?: boolean;
    readonly parts: readonly WrongPart[];
    readonly scores?: readonly SeatScore[];
    readonly shown?: readonly (LabeledGroups | LabeledTiles)[];
    readonly table?: readonly TableColumn[];
}

export interface HeldTiles {
    readonly called: readonly CalledGroup[];
    readonly groupSizes?: readonly number[];
    readonly tiles: readonly TileFace[];
}

export interface ChooseOption {
    readonly label: string;
    readonly leadsTo?: HeldTiles;
}

export interface PickStep extends TaskTexts {
    readonly called: readonly CalledGroup[];
    readonly faces: readonly TileFace[];
    readonly hand?: readonly TileFace[];
    readonly groupSizes?: readonly number[];
    readonly isLastDrawn?: boolean;
    readonly kind: "pick";
    readonly lastTile?: LabeledTile;
    readonly offered?: LabeledTile;
    readonly tapsDiscards?: boolean;
}

export interface ChooseStep extends TaskTexts {
    readonly hand?: HeldTiles;
    readonly kind: "choose";
    readonly lastTile?: LabeledTile;
    readonly offered?: LabeledTile;
    readonly options: readonly ChooseOption[];
}

export interface ShownHand {
    readonly about: string;
    readonly hand: HeldTiles;
    readonly name: string;
}

export interface ShowStep extends StepTexts {
    readonly hands: readonly ShownHand[];
    readonly kind: "show";
}

type TaskStep = ChooseStep | PickStep;

export type LessonStep = ExploreStep | ShowStep | TaskStep;

export interface LessonContent {
    readonly recap: readonly string[];
    readonly steps: readonly LessonStep[];
}

export interface StepVisit {
    readonly picked: readonly number[];
    readonly step: LessonStep;
    readonly tapped: number | null;
}

export interface LessonState {
    step: number;
    visits: readonly StepVisit[];
}

export interface LessonActions {
    readonly goTo: (step: number) => void;
    readonly saveAgain: () => void;
    readonly tap: (item: number) => void;
}

export interface OpenQuestion {
    readonly number: number;
    readonly step: number;
}

function inLesson(step: number, { length }: readonly unknown[]): boolean {
    const recap = length + 1;
    return Number.isInteger(step) && step >= 1 && step <= recap;
}

export function createLessonState({ steps }: LessonContent, search: string): LessonState {
    const asked = Number(new URLSearchParams(search).get("step"));
    return {
        step: inLesson(asked, steps) ? asked : 1,
        visits: steps.map((step) => ({ picked: [], step, tapped: null })),
    };
}

export function isRecap({ step, visits }: LessonState): boolean {
    return step > visits.length;
}

export function goToStep(state: LessonState, step: number): boolean {
    if (!inLesson(step, state.visits)) {
        return false;
    }
    state.step = step;
    return true;
}

export function isTask(step: LessonStep): step is TaskStep {
    return step.kind === "pick" || step.kind === "choose";
}

export function isAnswered({ picked, step }: StepVisit): boolean {
    return isTask(step) && step.answers.every((item) => picked.includes(item));
}

export function awaitsAnswer(visit: StepVisit): boolean {
    return isTask(visit.step) && !isAnswered(visit);
}

export function tappedPart({ parts }: TaskStep, tapped: number | null): WrongPart | null {
    return parts.find(({ items }) => tapped !== null && items.includes(tapped)) ?? null;
}

export function isTapExplained(visit: StepVisit): boolean {
    return (
        isAnswered(visit) || (isTask(visit.step) && tappedPart(visit.step, visit.tapped) !== null)
    );
}

export function firstOpenQuestion({ visits }: LessonState): OpenQuestion | null {
    const questions = visits
        .map((visit, index) => ({ step: index + 1, visit }))
        .filter(({ visit: { step } }) => isTask(step) && step.isClosing === true);
    const open = questions.findIndex(({ visit }) => !isAnswered(visit));
    const question = questions[open];
    return question === undefined ? null : { number: open + 1, step: question.step };
}

function afterTap(visit: StepVisit, item: number): StepVisit {
    const { picked, step } = visit;
    if (picked.includes(item)) {
        return { picked: picked.filter((kept) => kept !== item), step, tapped: null };
    }
    const isAnswer = isTask(step) && step.answers.includes(item);
    return { picked: isAnswer ? [...picked, item] : [], step, tapped: item };
}

export function tapItem(state: LessonState, item: number): void {
    state.visits = state.visits.map((visit, index) =>
        index === state.step - 1 ? afterTap(visit, item) : visit,
    );
}
