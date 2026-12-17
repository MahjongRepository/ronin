/**
 * Make every element of the page outside `inside` inert, for an overlay drawn inside it that covers the rest, and
 * return the undo, which frees only the elements this call made inert.
 */
export function makeInertOutside(inside: HTMLElement): () => void {
    const covered: Element[] = [];
    for (let node: Element = inside; node !== document.body;) {
        const parent = node.parentElement;
        if (parent === null) {
            break;
        }
        for (const sibling of parent.children) {
            if (sibling !== node && !sibling.hasAttribute("inert")) {
                sibling.setAttribute("inert", "");
                covered.push(sibling);
            }
        }
        node = parent;
    }
    return () => {
        for (const element of covered) {
            element.removeAttribute("inert");
        }
    };
}
