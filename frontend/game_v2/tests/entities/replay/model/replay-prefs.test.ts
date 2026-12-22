import { describe, expect, it } from "vitest";

import { DEFAULT_REPLAY_PREFS, readReplayPrefs } from "@/entities/replay";

describe("readReplayPrefs", () => {
    it("keeps only the readable fields of what was stored, the defaults for the rest", () => {
        expect(readReplayPrefs({ hideHands: true, speed: 2 })).toEqual({
            hideHands: true,
            showControls: true,
            showHints: true,
            showRonpai: true,
            showTsumogiri: true,
        });
        expect(
            readReplayPrefs({
                hideHands: "yes",
                showControls: false,
                showHints: false,
                showRonpai: false,
                showTsumogiri: false,
            }),
        ).toEqual({
            hideHands: false,
            showControls: false,
            showHints: false,
            showRonpai: false,
            showTsumogiri: false,
        });
        expect(readReplayPrefs("not settings")).toEqual(DEFAULT_REPLAY_PREFS);
    });
});
