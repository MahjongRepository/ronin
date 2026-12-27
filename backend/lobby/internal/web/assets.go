package web

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const (
	lobbyEntry      = "src/index.ts"
	lobbyTextsDir   = "src/i18n/locales/"
	sharedTextsDir  = "../shared/src/locales/"
	lobbyAssetsPath = "/lobby-assets"
	hashedFilesDir  = "assets/"
	releasesURL     = "https://github.com/MahjongRepository/ronin/releases/tag"

	hashedFileCacheControl = "public, max-age=31536000, immutable"

	brotliCopySuffix = ".br"
	brotliEncoding   = "br"
)

type lobbyAssetURLs struct {
	css string
	js  string

	textsByLocale map[string][]string
}

func (u lobbyAssetURLs) lacksTexts() bool {
	return slices.ContainsFunc(locales[:], func(locale string) bool { return len(u.textsByLocale[locale]) != 2 })
}

func lobbyAssetURLsOf(assetsDir, viteDevURL string) (lobbyAssetURLs, error) {
	if viteDevURL != "" {
		return lobbyAssetURLs{css: viteDevURL + "/src/styles/lobby-app.scss", js: viteDevURL + "/" + lobbyEntry}, nil
	}

	path := filepath.Join(assetsDir, ".vite", "manifest.json")
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return lobbyAssetURLs{}, nil
	}

	if err != nil {
		return lobbyAssetURLs{}, fmt.Errorf("read the vite manifest: %w", err)
	}

	var manifest map[string]struct {
		File string   `json:"file"`
		CSS  []string `json:"css"`
	}
	err = json.Unmarshal(data, &manifest)
	if err != nil {
		return lobbyAssetURLs{}, fmt.Errorf("parse the vite manifest %s: %w", path, err)
	}

	var urls lobbyAssetURLs
	entry := manifest[lobbyEntry]
	if entry.File != "" {
		urls.js = lobbyAssetsPath + "/" + entry.File
	}

	if len(entry.CSS) > 0 {
		urls.css = lobbyAssetsPath + "/" + entry.CSS[0]
	}

	urls.textsByLocale = map[string][]string{}
	for _, locale := range locales {
		for _, dir := range []string{lobbyTextsDir, sharedTextsDir} {
			texts := manifest[dir+locale+".json"]
			if texts.File != "" {
				urls.textsByLocale[locale] = append(urls.textsByLocale[locale], lobbyAssetsPath+"/"+texts.File)
			}
		}
	}

	return urls, nil
}

var typesMissingFromGoBuiltins = map[string]string{
	".ico":         "image/vnd.microsoft.icon",
	".webmanifest": "application/manifest+json",
	".mp3":         "audio/mpeg",
	".flac":        "audio/flac",
	".txt":         "text/plain; charset=utf-8",
}

func registerServedFileTypes() error {
	for ext, contentType := range typesMissingFromGoBuiltins {
		err := mime.AddExtensionType(ext, contentType)
		if err != nil {
			return fmt.Errorf("register the content type of %s: %w", ext, err)
		}
	}

	return nil
}

func isDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

func (s *Site) filesUnder(prefix, dir string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, prefix)
		if !fs.ValidPath(name) {
			s.Error(w, r, http.StatusNotFound)
			return
		}

		file, err := os.OpenInRoot(dir, name)
		if err != nil {
			s.Error(w, r, http.StatusNotFound)
			return
		}
		defer func() { _ = file.Close() }()

		info, err := file.Stat()
		if err != nil || info.IsDir() {
			s.Error(w, r, http.StatusNotFound)
			return
		}

		if !strings.HasPrefix(name, hashedFilesDir) {
			http.ServeContent(w, r, name, info.ModTime(), file)
			return
		}

		w.Header().Set("Cache-Control", hashedFileCacheControl)
		brotliCopy, err := os.OpenInRoot(dir, name+brotliCopySuffix)
		if err != nil {
			http.ServeContent(w, r, name, info.ModTime(), file)
			return
		}
		defer func() { _ = brotliCopy.Close() }()

		w.Header().Add("Vary", "Accept-Encoding")
		if !acceptsBrotliAtFullWeight(r) {
			http.ServeContent(w, r, name, info.ModTime(), file)
			return
		}

		w.Header().Set("Content-Encoding", brotliEncoding)
		http.ServeContent(w, withoutRange(r), name, info.ModTime(), brotliCopy)
	})
}

func acceptsBrotliAtFullWeight(r *http.Request) bool {
	for _, header := range r.Header.Values("Accept-Encoding") {
		for encoding := range strings.SplitSeq(header, ",") {
			if strings.EqualFold(strings.TrimSpace(encoding), brotliEncoding) {
				return true
			}
		}
	}

	return false
}

func withoutRange(r *http.Request) *http.Request {
	whole := r.Clone(r.Context())
	whole.Header.Del("Range")
	return whole
}
