import { type Locale } from "@ronin/shared/locale";

import { type MessageKey } from "@/learn/i18n";
import callsEn from "@/learn/lessons/calls/en.md?raw";
import callsJa from "@/learn/lessons/calls/ja.md?raw";
import callsRu from "@/learn/lessons/calls/ru.md?raw";
import defenseEn from "@/learn/lessons/defense/en.md?raw";
import defenseJa from "@/learn/lessons/defense/ja.md?raw";
import defenseRu from "@/learn/lessons/defense/ru.md?raw";
import furitenEn from "@/learn/lessons/furiten/en.md?raw";
import furitenJa from "@/learn/lessons/furiten/ja.md?raw";
import furitenRu from "@/learn/lessons/furiten/ru.md?raw";
import howToWinEn from "@/learn/lessons/how-to-win/en.md?raw";
import howToWinJa from "@/learn/lessons/how-to-win/ja.md?raw";
import howToWinRu from "@/learn/lessons/how-to-win/ru.md?raw";
import riichiEn from "@/learn/lessons/riichi/en.md?raw";
import riichiJa from "@/learn/lessons/riichi/ja.md?raw";
import riichiRu from "@/learn/lessons/riichi/ru.md?raw";
import scoringEn from "@/learn/lessons/scoring/en.md?raw";
import scoringJa from "@/learn/lessons/scoring/ja.md?raw";
import scoringRu from "@/learn/lessons/scoring/ru.md?raw";
import yakuEn from "@/learn/lessons/yaku/en.md?raw";
import yakuJa from "@/learn/lessons/yaku/ja.md?raw";
import yakuRu from "@/learn/lessons/yaku/ru.md?raw";

export interface Lesson {
    readonly about: MessageKey;
    readonly id: string;
    readonly source?: Readonly<Record<Locale, string>>;
    readonly title: MessageKey;
}

export interface Course {
    readonly about: MessageKey;
    readonly id: string;
    readonly lessons?: readonly Lesson[];
    readonly title: MessageKey;
}

const BASICS_LESSONS: readonly Lesson[] = [
    {
        about: "lesson.how_to_win.about",
        id: "how-to-win",
        source: { en: howToWinEn, ja: howToWinJa, ru: howToWinRu },
        title: "lesson.how_to_win.title",
    },
    {
        about: "lesson.yaku.about",
        id: "yaku",
        source: { en: yakuEn, ja: yakuJa, ru: yakuRu },
        title: "lesson.yaku.title",
    },
    {
        about: "lesson.riichi.about",
        id: "riichi",
        source: { en: riichiEn, ja: riichiJa, ru: riichiRu },
        title: "lesson.riichi.title",
    },
    {
        about: "lesson.calls.about",
        id: "calls",
        source: { en: callsEn, ja: callsJa, ru: callsRu },
        title: "lesson.calls.title",
    },
    {
        about: "lesson.furiten.about",
        id: "furiten",
        source: { en: furitenEn, ja: furitenJa, ru: furitenRu },
        title: "lesson.furiten.title",
    },
    {
        about: "lesson.scoring.about",
        id: "scoring",
        source: { en: scoringEn, ja: scoringJa, ru: scoringRu },
        title: "lesson.scoring.title",
    },
    {
        about: "lesson.defense.about",
        id: "defense",
        source: { en: defenseEn, ja: defenseJa, ru: defenseRu },
        title: "lesson.defense.title",
    },
];

export const COURSES: readonly Course[] = [
    {
        about: "course.basics.about",
        id: "basics",
        lessons: BASICS_LESSONS,
        title: "course.basics.title",
    },
    { about: "course.more.about", id: "more", title: "course.more.title" },
];
