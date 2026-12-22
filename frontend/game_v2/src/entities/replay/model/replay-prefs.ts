/** A reader's own replay settings, kept across replays: whether the other hands hide, the controls and hints show and tsumogiri is marked. */
export interface ReplayPrefs {
    readonly hideHands: boolean;
    readonly showControls: boolean;
    readonly showHints: boolean;
    readonly showRonpai: boolean;
    readonly showTsumogiri: boolean;
}

/** Where a replay view keeps its reader's settings: the entry hands it the browser's (`localStore`). */
export interface ReplayPrefsStore {
    readonly load: () => ReplayPrefs;
    readonly save: (prefs: ReplayPrefs) => void;
}

export const DEFAULT_REPLAY_PREFS: ReplayPrefs = {
    hideHands: false,
    showControls: true,
    showHints: true,
    showRonpai: true,
    showTsumogiri: true,
};

/** The reader's settings from whatever was kept for them: each readable field, the default for any other. */
export function readReplayPrefs(stored: unknown): ReplayPrefs {
    if (typeof stored !== "object" || stored === null) {
        return DEFAULT_REPLAY_PREFS;
    }
    const { hideHands, showControls, showHints, showRonpai, showTsumogiri } = {
        ...DEFAULT_REPLAY_PREFS,
        ...stored,
    };
    return {
        hideHands: typeof hideHands === "boolean" ? hideHands : DEFAULT_REPLAY_PREFS.hideHands,
        showControls:
            typeof showControls === "boolean" ? showControls : DEFAULT_REPLAY_PREFS.showControls,
        showHints: typeof showHints === "boolean" ? showHints : DEFAULT_REPLAY_PREFS.showHints,
        showRonpai: typeof showRonpai === "boolean" ? showRonpai : DEFAULT_REPLAY_PREFS.showRonpai,
        showTsumogiri:
            typeof showTsumogiri === "boolean" ? showTsumogiri : DEFAULT_REPLAY_PREFS.showTsumogiri,
    };
}
