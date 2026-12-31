package web

import (
	"bytes"
	"cmp"
	"embed"
	"fmt"
	"html/template"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

//go:embed templates
var templateFiles embed.FS

const (
	layoutTemplate = "layout.html"
	errorPage      = "error.html"
	shellPage      = "shell.html"
)

const (
	termsDocument   = "legal/terms"
	privacyDocument = "legal/privacy"
)

const (
	manualFrame               = "man/frame"
	manualRulesDocument       = "man/rules"
	manualRatingDocument      = "man/rating"
	manualTournamentsDocument = "man/tournaments"
	manualWallDocument        = "man/wall"
)

var (
	legalDocuments  = [...]string{termsDocument, privacyDocument}
	manualDocuments = [...]string{
		manualRulesDocument, manualRatingDocument, manualTournamentsDocument, manualWallDocument,
	}
)

func documentPage(document, locale string) string {
	return document + "." + locale + ".html"
}

func parsePages() (map[string]*template.Template, error) {
	layout, err := template.ParseFS(templateFiles, "templates/"+layoutTemplate)
	if err != nil {
		return nil, fmt.Errorf("parse the layout: %w", err)
	}

	base, err := extend(layout, "base.html")
	if err != nil {
		return nil, err
	}

	pages := map[string]*template.Template{}
	pages[shellPage], err = extend(layout, shellPage)
	if err != nil {
		return nil, err
	}

	pages[errorPage], err = extend(base, errorPage)
	if err != nil {
		return nil, err
	}

	for _, locale := range locales {
		err = addDocuments(pages, base, legalDocuments[:], locale)
		if err != nil {
			return nil, err
		}

		frame, err := extend(base, documentPage(manualFrame, locale))
		if err != nil {
			return nil, err
		}

		err = addDocuments(pages, frame, manualDocuments[:], locale)
		if err != nil {
			return nil, err
		}
	}

	return pages, nil
}

func addDocuments(
	pages map[string]*template.Template, parent *template.Template, documents []string, locale string,
) error {
	for _, document := range documents {
		name := documentPage(document, locale)
		page, err := extend(parent, name)
		if err != nil {
			return err
		}

		pages[name] = page
	}

	return nil
}

func extend(parent *template.Template, name string) (*template.Template, error) {
	clone, err := parent.Clone()
	if err != nil {
		return nil, fmt.Errorf("clone a template for %s: %w", name, err)
	}

	page, err := clone.ParseFS(templateFiles, "templates/"+name)
	if err != nil {
		return nil, fmt.Errorf("parse %s: %w", name, err)
	}

	return page, nil
}

type pageGlobals struct {
	GitCommit   string
	AppVersion  string
	ReleaseURL  string
	CurrentYear int
	DevMode     bool
	ViteDevURL  string
	LobbyCSSURL string
	LobbyJSURL  string
	GameAssets  string

	lobbyTextsURLs map[string][]string
}

type pageData struct {
	pageGlobals

	Locale      string
	CSRFToken   string
	SessionSeed string
	Document    string
	ErrorStatus int
	ErrorCode   string
	ErrorAction string

	catalogs catalogs
}

func (p pageData) DefaultTitle() string {
	return p.catalogs.translate(p.Locale, keyTitleDefault)
}

func (p pageData) SlowConnection() string {
	return p.catalogs.translate(p.Locale, keyConnectionSlow)
}

func (p pageData) LobbyTextsURLs() []string {
	return p.lobbyTextsURLs[p.Locale]
}

func (p pageData) TitleWithPage(page string) string {
	return p.catalogs.translate(p.Locale, keyTitleWithPage, "page", page)
}

func (s *Site) render(w http.ResponseWriter, r *http.Request, status int, name string, data pageData) {
	locale, fromCookie := requestLocale(r)
	data.pageGlobals = s.globals
	data.Locale = locale
	data.catalogs = s.catalogs
	data.CSRFToken = s.csrfToken(w, r)

	var page bytes.Buffer
	err := s.pages[name].ExecuteTemplate(&page, layoutTemplate, data)
	if err != nil {
		s.logger.Error("render a page", "page", name, "error", err)
		writePlainText(w, http.StatusInternalServerError)
		return
	}

	header := w.Header()
	header.Set("Content-Type", "text/html; charset=utf-8")
	header.Set("Content-Length", strconv.Itoa(page.Len()))
	header.Add("Vary", "Cookie")
	if !fromCookie {
		header.Add("Vary", "Accept-Language")
	}

	w.WriteHeader(status)
	_, _ = page.WriteTo(w)
}

func (s *Site) RenderShell(w http.ResponseWriter, r *http.Request, sessionSeed string) {
	w.Header().Set("Cache-Control", NoStore)
	s.render(w, r, http.StatusOK, shellPage, pageData{SessionSeed: sessionSeed})
}

const (
	errorCodeNotFound       = "not_found"
	errorCodeServer         = "server"
	errorCodeRefused        = "refused"
	errorCodeSessionExpired = "session_expired"
	lobbyPath               = "/"
)

func (s *Site) SessionExpired(w http.ResponseWriter, r *http.Request) {
	s.render(w, r, http.StatusForbidden, errorPage, pageData{
		ErrorStatus: http.StatusForbidden,
		ErrorCode:   errorCodeSessionExpired,
		ErrorAction: cmp.Or(sameOriginRefererPath(r), lobbyPath),
	})
}

func sameOriginRefererPath(r *http.Request) string {
	referer, err := url.Parse(r.Header.Get("Referer"))
	if err != nil || referer.Scheme != "http" && referer.Scheme != "https" || referer.Host != r.Host {
		return ""
	}

	path := "/" + strings.TrimLeft(referer.EscapedPath(), "/\\")
	if referer.RawQuery != "" {
		return path + "?" + referer.RawQuery
	}

	return path
}

func (s *Site) Error(w http.ResponseWriter, r *http.Request, status int) {
	if !strings.Contains(r.Header.Get("Accept"), "text/html") {
		writePlainText(w, status)
		return
	}

	code := errorCodeRefused
	switch {
	case status == http.StatusNotFound:
		code = errorCodeNotFound
	case status >= http.StatusInternalServerError:
		code = errorCodeServer
	}

	s.render(w, r, status, errorPage, pageData{ErrorStatus: status, ErrorCode: code, ErrorAction: lobbyPath})
}

func writePlainText(w http.ResponseWriter, status int) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(http.StatusText(status)))
}

func (s *Site) terms(w http.ResponseWriter, r *http.Request) {
	s.document(w, r, termsDocument)
}

func (s *Site) privacy(w http.ResponseWriter, r *http.Request) {
	s.document(w, r, privacyDocument)
}

func (s *Site) manualRules(w http.ResponseWriter, r *http.Request) {
	s.document(w, r, manualRulesDocument)
}

func (s *Site) manualRating(w http.ResponseWriter, r *http.Request) {
	s.document(w, r, manualRatingDocument)
}

func (s *Site) manualTournaments(w http.ResponseWriter, r *http.Request) {
	s.document(w, r, manualTournamentsDocument)
}

func (s *Site) manualWall(w http.ResponseWriter, r *http.Request) {
	s.document(w, r, manualWallDocument)
}

func (s *Site) document(w http.ResponseWriter, r *http.Request, document string) {
	locale, _ := requestLocale(r)
	s.render(w, r, http.StatusOK, documentPage(document, locale), pageData{Document: document})
}
