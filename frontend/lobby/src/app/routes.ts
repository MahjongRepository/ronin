import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { type Locale } from "@ronin/shared/locale";
import {
    type Mount,
    type MountedView,
    type NavigateOptions,
    type Route,
    type ViewRoute,
    lazyRoute,
} from "@ronin/shared/router";

import { mountAchievementsHidden } from "@/app/achievements-hidden";
import { renderAchievementsLoading } from "@/app/achievements-loading";
import { renderLearnLoading } from "@/app/learn-loading";
import { pageFailedView } from "@/app/page-failed";
import { type Session, fetchSession, parseSession } from "@/app/session";
import {
    mountConfirmEmailView,
    mountForgotPasswordView,
    mountLoginView,
    mountRegisterView,
    mountResetPasswordView,
} from "@/auth";
import { mountHandAnalysisView } from "@/hand-analysis";
import { mountHistoryView } from "@/history";
import type * as LearnModule from "@/learn";
import { mountLobbyView } from "@/lobby";
import { mountRoomView } from "@/room";
import { mountSettingsView } from "@/settings";
import {
    mountPlayerStatsView,
    mountPlayersListView,
    mountStatsView,
    mountYakumanView,
} from "@/stats";
import { playerAchievementsPath } from "@/stats/state";
import { mountTournamentView } from "@/tournament";
import { mountTournamentsView } from "@/tournaments";

export interface RouteDeps {
    readonly navigate: (url: string, options?: NavigateOptions) => void;
    readonly onAchievementsChanged: () => void;
    readonly sessionSeed: () => unknown;
    readonly setLanguage: (locale: Locale) => void;
}

function mountSignedInOnly(
    url: URL,
    deps: RouteDeps,
    mountView: (sessionLoaded: Promise<Session | null>) => MountedView,
    knownSession: Session | null = parseSession(deps.sessionSeed()),
): MountedView {
    let disposed = false;
    const sessionLoaded = knownSession === null ? fetchSession() : Promise.resolve(knownSession);
    async function sendSignedOutToLogin(): Promise<void> {
        const session = await sessionLoaded;
        if (disposed || session === null || session.user !== null) {
            return;
        }
        const next = encodeURIComponent(url.pathname + url.search);
        deps.navigate(`/login?next=${next}`, { replace: true });
    }

    const mounted = mountView(sessionLoaded);
    void sendSignedOutToLogin();
    return {
        rerender: mounted.rerender,
        unmount: () => {
            disposed = true;
            mounted.unmount();
        },
    };
}

interface AchievementsRouteOptions {
    readonly knownSession?: () => Session | null;
    readonly onSession?: (session: Session | null) => void;
}

function lazyAchievementsRoute(
    pattern: RegExp,
    deps: RouteDeps,
    { knownSession, onSession }: AchievementsRouteOptions,
): ViewRoute {
    return {
        mount: (host, params, url) => {
            const username = params.username ?? null;
            let latestUrl = url;
            let view: MountedView | null = null;
            let disposed = false;
            function mountLoading(sessionLoaded: Promise<Session | null>): MountedView {
                const sessionHandled = sessionLoaded.then((session) => {
                    if (!disposed) {
                        onSession?.(session);
                    }
                });
                renderAchievementsLoading(host, username, url.searchParams.has("category"));
                return lazyRoute(
                    pattern,
                    async () => {
                        const { mountAchievementsView } = await import("@/achievements");
                        return (viewHost) => {
                            view = mountAchievementsView(
                                viewHost,
                                sessionHandled,
                                latestUrl,
                                username,
                            );
                            return view;
                        };
                    },
                    pageFailedView,
                ).mount(host, params, url);
            }
            const mounted = mountSignedInOnly(
                url,
                deps,
                mountLoading,
                knownSession?.() ?? undefined,
            );
            return {
                ...mounted,
                unmount: () => {
                    disposed = true;
                    mounted.unmount();
                },
                update: (next) => {
                    latestUrl = next;
                    view?.update?.(next);
                },
            };
        },
        pattern,
    };
}

const achievementSetting = achievementSettingStore();

function hiddenByChoice(route: ViewRoute, deps: RouteDeps): Route {
    return {
        mount: (host, params, url) => {
            let latestUrl = url;
            let { shown } = achievementSetting.load();
            let view = open();
            function open(): MountedView {
                return shown
                    ? route.mount(host, params, latestUrl)
                    : mountSignedInOnly(latestUrl, deps, () => mountAchievementsHidden(host));
            }
            return {
                rerender: () => {
                    if (achievementSetting.load().shown === shown) {
                        view.rerender();
                        return;
                    }
                    view.unmount();
                    shown = !shown;
                    view = open();
                },
                unmount: () => view.unmount(),
                update: (next) => {
                    latestUrl = next;
                    view.update?.(next);
                },
            };
        },
        pattern: route.pattern,
    };
}

function achievementsRoutes(deps: RouteDeps): Route[] {
    let redirectedSession: Session | null = null;
    function openOwnPage(session: Session | null): void {
        const user = session?.user ?? null;
        if (user !== null && !user.isGuest) {
            const address = playerAchievementsPath(user.username) + window.location.search;
            redirectedSession = session;
            deps.navigate(address, { replace: true });
            redirectedSession = null;
        }
    }
    return [
        hiddenByChoice(
            lazyAchievementsRoute(/^\/achievements\/?$/, deps, { onSession: openOwnPage }),
            deps,
        ),
        hiddenByChoice(
            lazyAchievementsRoute(/^\/stats\/players\/(?<username>[^/]+)\/achievements\/?$/, deps, {
                knownSession: () => redirectedSession,
            }),
            deps,
        ),
    ];
}

function learnRoutes(deps: RouteDeps): Route[] {
    let loaded: typeof LearnModule | null = null;
    async function load(): Promise<Mount> {
        const knownSession = parseSession(deps.sessionSeed());
        const learn = await import("@/learn");
        loaded = learn;
        return (host, params) => learn.mountLearnView(host, params, knownSession);
    }
    return [
        /^\/learn\/?$/,
        /^\/learn\/(?<course>[^/]+)\/?$/,
        /^\/learn\/(?<course>[^/]+)\/(?<lesson>[^/]+)\/?$/,
    ].map((pattern) => {
        const route = lazyRoute(pattern, load, pageFailedView);
        return {
            mount: (host, params, url) => {
                if (loaded !== null) {
                    return loaded.mountLearnView(host, params, parseSession(deps.sessionSeed()));
                }
                renderLearnLoading(host, params.course === undefined);
                return route.mount(host, params, url);
            },
            pattern,
        };
    });
}

function developmentRoutes(): Route[] {
    if (!import.meta.env.DEV) {
        return [];
    }
    return [
        lazyRoute(
            /^\/storybook\/?$/,
            async () => {
                const { mountStorybookView } = await import("@/storybook");
                return mountStorybookView;
            },
            pageFailedView,
        ),
    ];
}

export function lobbyRoutes(deps: RouteDeps): Route[] {
    return [
        {
            mount: (host, _params, url) =>
                mountLobbyView(host, url, {
                    navigate: deps.navigate,
                    seededSession: parseSession(deps.sessionSeed()),
                }),
            pattern: /^\/$/,
        },
        {
            mount: (host, params) =>
                mountRoomView(host, params.id ?? "", { navigate: deps.navigate }),
            pattern: /^\/rooms\/(?<id>[^/]+)\/?$/,
        },
        {
            mount: (host) => mountTournamentsView(host, { navigate: deps.navigate }),
            pattern: /^\/tournaments\/?$/,
        },
        {
            mount: (host, params) =>
                mountTournamentView(host, params.id ?? "", { navigate: deps.navigate }),
            pattern: /^\/tournaments\/(?<id>[^/]+)\/?$/,
        },
        {
            mount: (host, _params, url) => mountHistoryView(host, url, { navigate: deps.navigate }),
            pattern: /^\/games\/?$/,
        },
        {
            mount: (host, _params, url) => mountHandAnalysisView(host, url),
            pattern: /^\/tools\/analysis\/?$/,
        },
        {
            mount: (host, _params, url) => mountLoginView(host, url, deps.sessionSeed()),
            pattern: /^\/login\/?$/,
        },
        {
            mount: (host, _params, url) => mountRegisterView(host, url, deps.sessionSeed()),
            pattern: /^\/register\/?$/,
        },
        {
            mount: (host, _params, url) => mountForgotPasswordView(host, url, deps.sessionSeed()),
            pattern: /^\/forgot-password\/?$/,
        },
        {
            mount: (host, _params, url) => mountResetPasswordView(host, url, deps.sessionSeed()),
            pattern: /^\/reset-password\/?$/,
        },
        {
            mount: (host) => mountConfirmEmailView(host),
            pattern: /^\/confirm-email\/?$/,
        },
        {
            mount: (host, _params, url) =>
                mountSignedInOnly(url, deps, () =>
                    mountSettingsView(host, url, {
                        onAchievementsChanged: deps.onAchievementsChanged,
                        setLanguage: deps.setLanguage,
                    }),
                ),
            pattern: /^\/settings\/?$/,
        },
        {
            mount: (host, _params, url) =>
                mountSignedInOnly(url, deps, () => mountStatsView(host, url)),
            pattern: /^\/stats\/?$/,
        },
        {
            mount: (host, _params, url) =>
                mountSignedInOnly(url, deps, () => mountPlayersListView(host, url)),
            pattern: /^\/stats\/players\/?$/,
        },
        {
            mount: (host, params, url) =>
                mountSignedInOnly(url, deps, () =>
                    mountPlayerStatsView(host, params.username ?? "", url),
                ),
            pattern: /^\/stats\/players\/(?<username>[^/]+)\/?$/,
        },
        {
            mount: (host, _params, url) =>
                mountSignedInOnly(url, deps, () => mountYakumanView(host, url)),
            pattern: /^\/stats\/yakuman\/?$/,
        },
        ...achievementsRoutes(deps),
        ...learnRoutes(deps),
        lazyRoute(
            /^\/admin\/monitoring\/?$/,
            async () => {
                const { mountMonitoringView } = await import("@/monitoring");
                return mountMonitoringView;
            },
            pageFailedView,
        ),
        ...developmentRoutes(),
    ];
}
