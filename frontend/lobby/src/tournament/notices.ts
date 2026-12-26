import { isRecord, readString } from "@/api";
import { readNames } from "@/current-games";
import { finalScoreText } from "@/history/final-score";
import { finalScorePoints } from "@/history/state";
import { formatList, t } from "@/i18n";

function readResult(message: Record<string, unknown>): string[] | null {
    const { result } = message;
    if (message.end_reason !== "completed" || !Array.isArray(result)) {
        return null;
    }
    return result.filter(isRecord).map((entry) => {
        const name = readString(entry, "name") ?? "";
        const { final_score: tenths } = entry;
        return typeof tenths === "number"
            ? `${name}\u00a0${finalScoreText(finalScorePoints(tenths))}`
            : name;
    });
}

function describeNotice(message: Record<string, unknown>): string | null {
    const players = formatList(readNames(message) ?? []);
    switch (message.notice) {
        case "game_started": {
            return t("tournament.notice.game_started", { players });
        }
        case "game_not_started": {
            return t("tournament.notice.game_not_started", { players });
        }
        case "game_ended": {
            const result = readResult(message);
            return result === null
                ? t("tournament.notice.game_ended_unranked", { players })
                : t("tournament.notice.game_ended", { result: formatList(result) });
        }
        case "settings_changed": {
            return t("tournament.notice.settings_changed");
        }
        default: {
            return null;
        }
    }
}

export { describeNotice };
