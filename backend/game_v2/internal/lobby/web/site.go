package web

import (
	"html/template"
	"log/slog"
	"net/http"
	"time"
)

type Config struct {
	AllowedHosts       []string
	CORSOrigins        []string
	StaticDir          string
	AssetsDir          string
	ViteDevURL         string
	GameClientV2Dir    string
	GameClientV2DevURL string
	Version            string
	Commit             string
	DevMode            bool
}

type Site struct {
	cfg       Config
	logger    *slog.Logger
	pages     map[string]*template.Template
	catalogs  catalogs
	globals   pageGlobals
	devClient *http.Client
}

func New(cfg Config, logger *slog.Logger) (*Site, error) {
	pages, err := parsePages()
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
		},
		devClient: &http.Client{Timeout: devServerTimeout},
	}, nil
}

func (s *Site) Register(mux *http.ServeMux) error {
	mux.HandleFunc("GET /terms", s.Terms)
	mux.HandleFunc("GET /privacy", s.Privacy)
	mux.HandleFunc("GET /play/history/{game_id}", s.PlayPage)
	mux.HandleFunc("GET /play/observe/{game_id}", s.PlayPage)
	mux.HandleFunc("GET /play/analysis", s.PlayPage)
	mux.HandleFunc("GET /play/board", s.PlayPage)
	mux.HandleFunc("GET /play/storybook", s.storybookPlayPage)
	mux.HandleFunc("GET /play/storybook/{page}", s.storybookPlayPage)

	if isDir(s.cfg.StaticDir) {
		mux.Handle("GET /static/", s.filesUnder("/static/", s.cfg.StaticDir))
	}

	if isDir(s.cfg.AssetsDir) {
		mux.Handle("GET "+lobbyAssetsPath+"/", s.filesUnder(lobbyAssetsPath+"/", s.cfg.AssetsDir))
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

	mux.Handle("GET "+gameAssetsPath+"/", gameAssets)
	return nil
}

func (s *Site) storybookPlayPage(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.DevMode {
		s.Error(w, r, http.StatusNotFound)
		return
	}

	s.PlayPage(w, r)
}
