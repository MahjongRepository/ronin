import { afterEach, describe, expect, test, vi } from "vitest";

import { handleMessage } from "@/message-handlers";

afterEach(() => {
    vi.restoreAllMocks();
});

describe("handleMessage", () => {
    test.each(["not_known_yet", "constructor", undefined])(
        "reports and skips a message of type %s",
        (type) => {
            const reported = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const chat = vi.fn();
            handleMessage({ chat }, { type });
            expect(chat).not.toHaveBeenCalled();
            expect(reported).toHaveBeenCalledWith(expect.any(String), type);
        },
    );
});
