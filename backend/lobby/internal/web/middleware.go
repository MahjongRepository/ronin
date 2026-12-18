package web

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"runtime/debug"
	"slices"
	"strings"
)

const maxRequestBodyBytes = 4096

func (s *Site) Handler(mux *http.ServeMux) http.Handler {
	routed := s.answerUnroutedWithErrorPage(mux)
	return s.allowTrustedHosts(s.addSecurityHeaders(s.recoverPanics(capBody(newCORS(s.cfg.CORSOrigins, routed)))))
}

func (s *Site) answerUnroutedWithErrorPage(mux *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		muxAnswer, pattern := mux.Handler(r)
		if pattern != "" {
			mux.ServeHTTP(w, r)
			return
		}

		refusal := &muxRefusal{header: http.Header{}}
		muxAnswer.ServeHTTP(refusal, r)
		if refusal.status == http.StatusMethodNotAllowed {
			w.Header().Set("Allow", refusal.header.Get("Allow"))
			s.Error(w, r, http.StatusMethodNotAllowed)
			return
		}

		s.Error(w, r, http.StatusNotFound)
	})
}

type muxRefusal struct {
	header http.Header
	status int
}

func (m *muxRefusal) Header() http.Header         { return m.header }
func (m *muxRefusal) Write(b []byte) (int, error) { return len(b), nil }
func (m *muxRefusal) WriteHeader(status int)      { m.status = status }

func (s *Site) allowTrustedHosts(next http.Handler) http.Handler {
	anyHost := slices.Contains(s.cfg.AllowedHosts, "*")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host, _, _ := strings.Cut(r.Host, ":")
		if anyHost || slices.ContainsFunc(s.cfg.AllowedHosts, func(pattern string) bool {
			return host == pattern || strings.HasPrefix(pattern, "*.") && strings.HasSuffix(host, pattern[1:])
		}) {
			next.ServeHTTP(w, r)
			return
		}

		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte("Invalid host header"))
	})
}

type securityHeaders struct {
	lobbyCSP string
	gameCSP  string
}

func newSecurityHeaders(viteDevURL string) securityHeaders {
	var viteScript, viteConnect, viteImg, viteImgSource string
	if viteDevURL != "" {
		wsScheme := "ws"
		if u, err := url.Parse(viteDevURL); err == nil {
			if u.Scheme == "https" {
				wsScheme = "wss"
			}

			viteConnect = " " + viteDevURL + " " + wsScheme + "://" + u.Host
		}

		viteScript = " " + viteDevURL
		viteImg = "img-src 'self' " + viteDevURL + "; "
		viteImgSource = " " + viteDevURL
	}

	common := "default-src 'self'; script-src 'self'" + viteScript + "; style-src 'self' 'unsafe-inline'" +
		viteScript + "; font-src 'self'; "
	tail := "frame-ancestors 'none'; form-action 'self'; base-uri 'self'"

	return securityHeaders{
		lobbyCSP: common + viteImg + "connect-src 'self'" + viteConnect + "; " + tail,
		gameCSP: common + "img-src 'self' https:" + viteImgSource + "; connect-src 'self' ws: wss:" + viteConnect +
			"; " + tail,
	}
}

func isGamePath(path string) bool {
	return strings.HasPrefix(path, "/play/") || strings.HasPrefix(path, "/game-assets/")
}

func (s *Site) addSecurityHeaders(next http.Handler) http.Handler {
	headers := newSecurityHeaders(s.cfg.ViteDevURL)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		if isGamePath(r.URL.Path) {
			h.Set("Content-Security-Policy", headers.gameCSP)
			h.Set("Referrer-Policy", "no-referrer")
		} else {
			h.Set("Content-Security-Policy", headers.lobbyCSP)
		}

		next.ServeHTTP(w, r)
	})
}

func (s *Site) recoverPanics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			recovered := recover()
			if recovered == nil {
				return
			}

			if err, ok := recovered.(error); ok && errors.Is(err, http.ErrAbortHandler) {
				panic(recovered)
			}

			s.logger.Error("request failed", "method", r.Method, "path", r.URL.Path, "panic", recovered,
				"stack", string(debug.Stack()))
			s.Error(w, r, http.StatusInternalServerError)
		}()

		next.ServeHTTP(w, r)
	})
}

func capBody(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		r.Body = http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
		next.ServeHTTP(w, r)
	})
}

func ReadBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	body, err := io.ReadAll(r.Body)
	if err == nil {
		return body, true
	}

	switch _, tooLarge := errors.AsType[*http.MaxBytesError](err); {
	case tooLarge:
		JSON(w, http.StatusRequestEntityTooLarge, ErrorAnswer{Error: "Request body too large"})
	case r.Context().Err() == nil:
		JSON(w, http.StatusBadRequest, ErrorAnswer{Error: "invalid_body"})
	}

	return nil, false
}

type ErrorAnswer struct {
	Error string `json:"error"`
}

func JSON(w http.ResponseWriter, status int, body any) {
	encoded, err := json.Marshal(body)
	if err != nil {
		panic(fmt.Errorf("encode a JSON answer: %w", err))
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(encoded)
}

func NoStoreJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Cache-Control", NoStore)
	JSON(w, status, body)
}

func (s *Site) Fail(w http.ResponseWriter, r *http.Request, err error) {
	s.logger.Error("request failed", "method", r.Method, "path", r.URL.Path, "error", err)
	s.Error(w, r, http.StatusInternalServerError)
}
