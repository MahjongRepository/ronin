import { type Router, linkClickedInPlace } from "@ronin/shared/router";

import { toggleOfMenuHolding } from "@/app/chrome";
import { askQuestion } from "@/app/question";
import { t } from "@/i18n";

export function askBeforeGivingUpSeat(links: HTMLElement, router: Router): void {
    links.addEventListener("click", (event) => {
        const link = linkClickedInPlace(event);
        if (link === null || !router.leavingGivesUpSeat()) {
            return;
        }
        event.preventDefault();
        toggleOfMenuHolding(link)?.focus();
        const url = link.href;
        askQuestion({
            confirm: t("room.leave"),
            detail: t("room.leave_question.detail"),
            onConfirm: () => router.navigate(url, { replace: true }),
            refuse: t("room.leave_question.stay"),
            title: t("room.leave_question.title"),
        });
    });
}
