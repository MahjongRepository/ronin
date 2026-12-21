export const DISCARD_CLICKS = ["one", "two"] as const;

/** How many mouse clicks on a tile discard it: one, or two, the first lifting it as a finger's tap does. */
export type DiscardClicks = (typeof DISCARD_CLICKS)[number];

/**
 * The keyboard and mouse settings this browser keeps: how many clicks discard a tile, a double-click's and a
 * right-click's shortcuts, and the keycaps on the decision controls and the hand.
 */
export interface InputSetting {
    readonly discardClicks: DiscardClicks;
    readonly doubleClick: boolean;
    readonly rightClick: boolean;
    readonly keyHints: boolean;
}

type InputFlag = "doubleClick" | "rightClick" | "keyHints";

export const INPUT_SETTING_KEY = "ronin.v2.input";
export const DEFAULT_INPUT_SETTING: InputSetting = {
    discardClicks: "one",
    doubleClick: false,
    keyHints: false,
    rightClick: true,
};

function storedField(stored: unknown, name: keyof InputSetting): unknown {
    return typeof stored === "object" && stored !== null && name in stored
        ? Reflect.get(stored, name)
        : undefined;
}

function storedFlag(stored: unknown, name: InputFlag): boolean {
    const value = storedField(stored, name);
    return typeof value === "boolean" ? value : DEFAULT_INPUT_SETTING[name];
}

function storedDiscardClicks(stored: unknown): DiscardClicks {
    const value = storedField(stored, "discardClicks");
    return DISCARD_CLICKS.find((clicks) => clicks === value) ?? DEFAULT_INPUT_SETTING.discardClicks;
}

/** The stored setting, each field read on its own, so one saved before a field existed keeps the choices it holds. */
export function readInputSetting(stored: unknown): InputSetting {
    return {
        discardClicks: storedDiscardClicks(stored),
        doubleClick: storedFlag(stored, "doubleClick"),
        keyHints: storedFlag(stored, "keyHints"),
        rightClick: storedFlag(stored, "rightClick"),
    };
}
