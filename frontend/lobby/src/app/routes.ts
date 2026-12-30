import { achievementSettingStore } from "@ronin/shared/achievement-setting";
import { type Locale } from "@ronin/shared/locale";
import {
    type MountedView,
    type NavigateOptions,
    type Route,
    type ViewRoute,
    lazyRoute,
} from "@ronin/shared/router";

import { mountAchievementsHidden } from "@/app/achievements-hidden";
import { nameAchievementsTab, renderAchievementsLoading } from "@/app/achievements-loading";
import { lazyPages } from "@/app/lazy-page";
import { renderLearnLoading } from "@/app/learn-loading";
import { pageCodeFailedView } from "@/app/page-failed";
import { type Session, fetchSession, lastKnownUser, parseSession } from "@/app/session";
import {
    mountConfirmEmailView,
    mountForgotPasswordView,
    mountLoginView,
    mountRegisterView,
    mountResetPasswordView,
} from "@/auth";
import { watchSlowAnswer } from "@/connection-notice";
import { t } from "@/i18n";
import { mountLobbyView } from "@/lobby";
import { mountRankedView } from "@/ranked";
import { mountRoomView } from "@/room";
import { mountSettingsView } from "@/settings";
import type * as StatsPages from "@/stats";
import { playerAchievementsPath } from "@/stats/state";
import { renderTournamentLoading } from "@/tournament/frame-ui";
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
                    pageCodeFailedView,
                    {
                        draw: () =>
                            renderAchievementsLoading(
                                host,
                                username,
                                latestUrl.searchParams.has("category"),
                            ),
                        nameTab: nameAchievementsTab,
                        watch: watchSlowAnswer,
                    },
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
    let knownSession: Session | null = null;
    const page = lazyPages(
        () => import("@/learn"),
        (host, params) => renderLearnLoading(host, params.course === undefined),
    );
    return [
        /^\/learn\/?$/,
        /^\/learn\/(?<course>[^/]+)\/?$/,
        /^\/learn\/(?<course>[^/]+)\/(?<lesson>[^/]+)\/?$/,
    ].map((pattern) => {
        const route = page(
            pattern,
            () => t("nav.learn"),
            (learn) => (host, params) => learn.mountLearnView(host, params, knownSession),
        );
        return {
            mount: (host, params, url) => {
                knownSession = parseSession(deps.sessionSeed());
                return route.mount(host, params, url);
            },
            pattern,
        };
    });
}

interface StatsPageMount {
    readonly host: HTMLElement;
    readonly params: Record<string, string>;
    readonly sessionLoaded: Promise<Session | null>;
    readonly url: URL;
}

function statsRoutes(deps: RouteDeps): Route[] {
    const page = lazyPages(() => import("@/stats"));
    function statsRoute(
        pattern: RegExp,
        title: (params: Record<string, string>) => string,
        open: (stats: typeof StatsPages, mount: StatsPageMount) => MountedView,
    ): Route {
        return {
            mount: (host, params, url) =>
                mountSignedInOnly(url, deps, (sessionLoaded) =>
                    page(
                        pattern,
                        title,
                        (stats) => () => open(stats, { host, params, sessionLoaded, url }),
                    ).mount(host, params, url),
                ),
            pattern,
        };
    }
    return [
        statsRoute(
            /^\/stats\/?$/,
            () => t("nav.stats"),
            (stats, { host, sessionLoaded, url }) => stats.mountStatsView(host, url, sessionLoaded),
        ),
        statsRoute(
            /^\/stats\/players\/?$/,
            () => t("stats.tab.all"),
            (stats, { host, sessionLoaded, url }) =>
                stats.mountPlayersListView(host, url, sessionLoaded),
        ),
        statsRoute(
            /^\/stats\/players\/(?<username>[^/]+)\/?$/,
            ({ username }) =>
                username === undefined || username === lastKnownUser()?.username
                    ? t("nav.stats")
                    : username,
            (stats, { host, params, sessionLoaded, url }) =>
                stats.mountPlayerStatsView(host, params.username ?? "", url, sessionLoaded),
        ),
        statsRoute(
            /^\/stats\/yakuman\/?$/,
            () => t("stats.tab.yakuman"),
            (stats, { host, url }) => stats.mountYakumanView(host, url),
        ),
    ];
}

function gamesRoutes({ navigate }: RouteDeps): Route[] {
    return [
        {
            mount: (host) => mountTournamentsView(host, { navigate }),
            pattern: /^\/tournaments\/?$/,
        },
        lazyPages(
            () => import("@/tournament"),
            (host, params) => renderTournamentLoading(host, params.id ?? ""),
        )(
            /^\/tournaments\/(?<id>[^/]+)\/?$/,
            () => t("tournament.fallback_name"),
            (page) => (host, params) =>
                page.mountTournamentView(host, params.id ?? "", { navigate }),
        ),
        lazyPages(() => import("@/history"))(
            /^\/games\/?$/,
            () => t("nav.games"),
            (page) => (host, _params, url) => page.mountHistoryView(host, url, { navigate }),
        ),
        lazyPages(() => import("@/hand-analysis"))(
            /^\/tools\/analysis\/?$/,
            () => t("analysis.title"),
            (page) => (host, _params, url) => page.mountHandAnalysisView(host, url),
        ),
    ];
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
            pageCodeFailedView,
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
            mount: (host, params, url) =>
                mountSignedInOnly(url, deps, () =>
                    mountRankedView(host, params.gameType ?? "", { navigate: deps.navigate }),
                ),
            pattern: /^\/ranked\/(?<gameType>[^/]+)\/?$/,
        },
        ...gamesRoutes(deps),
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
        ...statsRoutes(deps),
        ...achievementsRoutes(deps),
        ...learnRoutes(deps),
        lazyRoute(
            /^\/admin\/monitoring\/?$/,
            async () => {
                const { mountMonitoringView } = await import("@/monitoring");
                return mountMonitoringView;
            },
            pageCodeFailedView,
        ),
        ...developmentRoutes(),
    ];
}
