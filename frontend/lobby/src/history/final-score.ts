import { formatNumber } from "@/i18n";

export function finalScoreText(points: number): string {
    const text = formatNumber(points, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
    return points > 0 ? `+${text}` : text;
}
