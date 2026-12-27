package web

import (
	"errors"
	"fmt"
	"html/template"
	"io"
	"io/fs"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const (
	gameAssetsPath       = "/game-assets/v2"
	gamePageFile         = "index.html"
	devServerTimeout     = 30 * time.Second
	gamePageLangAnchor   = `<html lang="en"`
	gamePageLoaderAnchor = `<div id="page-loader"></div>`
)

var forwardedDevPageHeaders = [...]string{"Content-Type", "Cache-Control", "Etag"}

var gamePageAsset = regexp.MustCompile(`(?:src|href)="(` + gameAssetsPath + `/assets/[^" ]+)"`)

func gamePageAssets(clientDir, devURL string) (string, error) {
	if devURL != "" {
		return "", nil
	}

	page, err := os.ReadFile(filepath.Join(clientDir, gamePageFile))
	if errors.Is(err, fs.ErrNotExist) {
		return "", nil
	}

	if err != nil {
		return "", fmt.Errorf("read the game client page: %w", err)
	}

	var urls []string
	for _, match := range gamePageAsset.FindAllStringSubmatch(string(page), -1) {
		urls = append(urls, match[1])
	}

	return strings.Join(urls, " "), nil
}

func (s *Site) localizeGamePage(page, locale string) string {
	if strings.Count(page, gamePageLangAnchor) != 1 || strings.Count(page, gamePageLoaderAnchor) != 1 {
		s.logger.Error("game client page lacks its localization anchors", "lang", gamePageLangAnchor,
			"mount", gamePageLoaderAnchor)
		return page
	}

	loading := template.HTMLEscapeString(s.catalogs.translate(locale, keyGamePageLoading))
	page = strings.Replace(page, gamePageLangAnchor, `<html lang="`+locale+`"`, 1)
	return strings.Replace(page, gamePageLoaderAnchor, `<div id="page-loader" data-loading="`+loading+`"></div>`, 1)
}

func (s *Site) PlayPage(w http.ResponseWriter, r *http.Request) {
	locale, _ := requestLocale(r)
	if s.cfg.GameClientV2DevURL != "" {
		s.serveDevGamePage(w, r, locale)
		return
	}

	page, err := os.ReadFile(filepath.Join(s.cfg.GameClientV2Dir, gamePageFile))
	if err != nil {
		s.logger.Warn("game client page not found", "dir", s.cfg.GameClientV2Dir, "error", err)
		s.Error(w, r, http.StatusServiceUnavailable)
		return
	}

	writeHTML(w, http.StatusOK, s.localizeGamePage(string(page), locale))
}

func (s *Site) serveDevGamePage(w http.ResponseWriter, r *http.Request, locale string) {
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, s.cfg.GameClientV2DevURL+gameAssetsPath+"/", nil)
	if err != nil {
		s.Error(w, r, http.StatusBadGateway)
		return
	}

	req.Header.Set("Accept", "text/html")
	resp, err := s.devClient.Do(req)
	if err != nil {
		s.logger.Error("game client dev server unreachable", "origin", s.cfg.GameClientV2DevURL, "error", err)
		s.Error(w, r, http.StatusBadGateway)
		return
	}
	defer func() { _ = resp.Body.Close() }()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		s.logger.Error("read the game client dev page", "origin", s.cfg.GameClientV2DevURL, "error", err)
		s.Error(w, r, http.StatusBadGateway)
		return
	}

	if resp.StatusCode != http.StatusOK {
		for _, name := range forwardedDevPageHeaders {
			if value := resp.Header.Get(name); value != "" {
				w.Header().Set(name, value)
			}
		}

		w.WriteHeader(resp.StatusCode)
		_, _ = w.Write(body)
		return
	}

	writeHTML(w, http.StatusOK, s.localizeGamePage(string(body), locale))
}

func writeHTML(w http.ResponseWriter, status int, page string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	_, _ = io.WriteString(w, page)
}

func (s *Site) gameAssets() (http.Handler, error) {
	if s.cfg.GameClientV2DevURL == "" {
		return s.filesUnder(gameAssetsPath+"/", s.cfg.GameClientV2Dir), nil
	}

	target, err := url.Parse(s.cfg.GameClientV2DevURL)
	if err != nil {
		return nil, fmt.Errorf("parse the game client dev server URL: %w", err)
	}

	return &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) { pr.SetURL(target) },
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			s.logger.Error("game client dev server unreachable", "origin", s.cfg.GameClientV2DevURL, "path", r.URL.Path,
				"error", err)
			s.Error(w, r, http.StatusBadGateway)
		},
	}, nil
}
