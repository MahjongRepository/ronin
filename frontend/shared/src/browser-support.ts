const BOARD_CSS_CONDITIONS = ["selector(:has(*))", "(container-type: size)", "(height: 100dvh)"];

export interface CssSupport {
    supports: (conditionText: string) => boolean;
}

export function supportsBoardCss(css: CssSupport | undefined = globalThis.CSS): boolean {
    return css !== undefined && BOARD_CSS_CONDITIONS.every((condition) => css.supports(condition));
}
