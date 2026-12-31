package web

import (
	"html/template"
	"log/slog"
	"net/http"
	"net/url"
	"time"
)

type Config struct {
	AllowedHosts       []string
	CORSOrigins        []string
	PublicOrigin       string
	StaticDir          string
	AssetsDir          string
	ViteDevURL         string
	GameClientV2Dir    string
	GameClientV2DevURL string
	Version            string
	Commit             string
	DevMode            bool
	CookieSecure       bool
}

type Site struct {
	cfg       Config
	logger    *slog.Logger
	pages     map[string]*template.Template
	catalogs  catalogs
	globals   pageGlobals
	devClient *http.Client

	emails map[string]*template.Template

	browserErrors         *KeyedRateLimiter
	browserErrorsByClient *KeyedRateLimiter
}

func New(cfg Config, logger *slog.Logger) (*Site, error) {
	err := registerServedFileTypes()
	if err != nil {
		return nil, err
	}

	pages, err := parsePages()
	if err != nil {
		return nil, err
	}

	emails, err := parseEmails()
	if err != nil {
		return nil, err
	}

	loaded, err := loadCatalogs()
	if err != nil {
		return nil, err
	}

	assets, err := lobbyAssetURLsOf(cfg.AssetsDir, cfg.ViteDevURL)
	if err != nil {
		return nil, err
	}

	if assets.js != "" && cfg.ViteDevURL == "" && assets.lacksTexts() {
		logger.Warn("not every language's texts are in the lobby build, so pages load them late", "dir", cfg.AssetsDir)
	}

	gameAssets, err := gamePageAssets(cfg.GameClientV2Dir, cfg.GameClientV2DevURL)
	if err != nil {
		return nil, err
	}

	if gameAssets == "" && cfg.GameClientV2DevURL == "" {
		logger.Warn("no game client files for the lobby to preload", "dir", cfg.GameClientV2Dir)
	}

	releaseURL := ""
	if !cfg.DevMode {
		releaseURL = releasesURL + "/" + cfg.Version
	}

	return &Site{
		cfg:      cfg,
		logger:   logger,
		pages:    pages,
		catalogs: loaded,
		globals: pageGlobals{
			GitCommit:   cfg.Commit,
			AppVersion:  cfg.Version,
			ReleaseURL:  releaseURL,
			CurrentYear: time.Now().UTC().Year(),
			DevMode:     cfg.DevMode,
			ViteDevURL:  cfg.ViteDevURL,
			LobbyCSSURL: assets.css,
			LobbyJSURL:  assets.js,

			lobbyTextsURLs: assets.textsByLocale,
			GameAssets:     gameAssets,
		},
		devClient: &http.Client{Timeout: devServerTimeout},

		emails: emails,

		browserErrors:         NewKeyedRateLimiter(browserErrorsPerSecond, browserErrorsBurst),
		browserErrorsByClient: NewKeyedRateLimiter(browserErrorsPerClientPerSecond, browserErrorsPerClientBurst),
	}, nil
}

func (s *Site) Register(route func(pattern string, handler http.Handler)) error {
	route("POST /api/lobby/browser-errors", http.HandlerFunc(s.browserError))
	route("GET /terms", http.HandlerFunc(s.terms))
	route("GET /privacy", http.HandlerFunc(s.privacy))
	route("GET /man", http.HandlerFunc(s.manualRules))
	route("GET /man/rating", http.HandlerFunc(s.manualRating))
	route("GET /man/tournaments", http.HandlerFunc(s.manualTournaments))
	route("GET /man/wall", http.HandlerFunc(s.manualWall))
	route("GET /play/observe/{game_id}", http.HandlerFunc(s.PlayPage))
	route("GET /play/analysis", http.HandlerFunc(movedHandAnalysis))
	route("GET /play/board", http.RedirectHandler("/settings?tab=board", http.StatusSeeOther))
	route("GET /play/storybook", http.HandlerFunc(s.storybookPlayPage))
	route("GET /play/storybook/{page}", http.HandlerFunc(s.storybookPlayPage))

	if isDir(s.cfg.StaticDir) {
		route("GET /static/", s.filesUnder("/static/", s.cfg.StaticDir))
	}

	if isDir(s.cfg.AssetsDir) {
		route("GET "+lobbyAssetsPath+"/", s.filesUnder(lobbyAssetsPath+"/", s.cfg.AssetsDir))
	} else {
		s.logger.Warn("lobby assets directory not found, /lobby-assets/ will not be served", "path", s.cfg.AssetsDir)
	}

	if s.cfg.GameClientV2DevURL == "" && !isDir(s.cfg.GameClientV2Dir) {
		s.logger.Warn("game client directory not found, the game client will not be served",
			"path", s.cfg.GameClientV2Dir)
		return nil
	}

	gameAssets, err := s.gameAssets()
	if err != nil {
		return err
	}

	route("GET "+gameAssetsPath+"/", gameAssets)
	return nil
}

func movedHandAnalysis(w http.ResponseWriter, r *http.Request) {
	moved := url.URL{Path: "/tools/analysis", RawQuery: r.URL.RawQuery}
	http.Redirect(w, r, moved.String(), http.StatusSeeOther)
}

func (s *Site) storybookPlayPage(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.DevMode {
		s.Error(w, r, http.StatusNotFound)
		return
	}

	s.PlayPage(w, r)
}
