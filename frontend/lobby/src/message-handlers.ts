import { type MessageHandler } from "@/lobby-socket";

export type MessageHandlers<Type extends string> = Readonly<Record<Type, MessageHandler>>;

function hasHandler<Type extends string>(
    handlers: MessageHandlers<Type>,
    type: unknown,
): type is Type {
    return typeof type === "string" && Object.hasOwn(handlers, type);
}

export function handleMessage<Type extends string>(
    handlers: MessageHandlers<Type>,
    message: Record<string, unknown>,
): void {
    const { type } = message;
    if (!hasHandler(handlers, type)) {
        console.error("socket message of unknown type skipped", type);
        return;
    }
    handlers[type](message);
}
