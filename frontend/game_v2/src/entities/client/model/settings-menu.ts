/** The settings menu in the board's corner: whether it is open, and its sound, animations and stickers switches. */
export const SETTINGS_FOCUS_KEY = "settings";

export const SETTINGS_TABS = ["game", "board"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export interface SettingsMenu {
    readonly open: boolean;
    readonly tab: SettingsTab;
    readonly soundOn: boolean;
    readonly animationsOn: boolean;
    readonly stickersOn: boolean;
}

/** The menu's own commands: the cog's toggle, a close (Escape, a click outside it) and its switches. */
export type SettingsMenuCommand =
    | {
          readonly kind:
              | "toggle_settings"
              | "close_settings"
              | "toggle_sound"
              | "toggle_animations"
              | "toggle_stickers_on";
      }
    | { readonly kind: "select_settings_tab"; readonly tab: SettingsTab };

/**
 * The menu after one of its own commands, and which setting changed and is to be saved; live and the replay share it,
 * each closing the menu on its own other input.
 */
export function stepSettingsMenu(
    menu: SettingsMenu,
    command: SettingsMenuCommand,
): { readonly menu: SettingsMenu; readonly saved: "sound" | "animations" | "stickers" | null } {
    switch (command.kind) {
        case "toggle_sound": {
            return { menu: { ...menu, soundOn: !menu.soundOn }, saved: "sound" };
        }
        case "toggle_animations": {
            return { menu: { ...menu, animationsOn: !menu.animationsOn }, saved: "animations" };
        }
        case "toggle_stickers_on": {
            return { menu: { ...menu, stickersOn: !menu.stickersOn }, saved: "stickers" };
        }
        case "select_settings_tab": {
            return { menu: { ...menu, tab: command.tab }, saved: null };
        }
        default: {
            return {
                menu: {
                    ...menu,
                    open: command.kind === "toggle_settings" && !menu.open,
                    tab: "game",
                },
                saved: null,
            };
        }
    }
}
