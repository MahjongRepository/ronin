const TENHOU_ANALYSIS_URL = "https://tenhou.net/2/?q=";

export function cleanNotation(input: string): string {
    return input.replaceAll(/\s/gu, "");
}

export function tenhouAnalysisUrl(notation: string): string {
    return `${TENHOU_ANALYSIS_URL}${encodeURIComponent(notation)}`;
}
