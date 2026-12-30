package web

import (
	"encoding/json"
	"net/http"
)

const (
	browserErrorsPerClientPerSecond = 1.0 / 60
	browserErrorsPerClientBurst     = 10
	browserErrorsPerSecond          = 1.0 / 30
	browserErrorsBurst              = 60
	everyClient                     = ""
	maxLoggedUserAgent              = 300
)

type browserError struct {
	App   string `json:"app"`
	Code  string `json:"code"`
	Page  string `json:"page"`
	Error string `json:"error"`
	Stack string `json:"stack"`
}

func (s *Site) browserError(w http.ResponseWriter, r *http.Request) {
	body, ok := ReadBody(w, r)
	if !ok {
		return
	}

	if r.Header.Get("Origin") != s.cfg.PublicOrigin {
		NoStoreJSON(w, http.StatusForbidden, ErrorAnswer{Error: "foreign_origin"})
		return
	}

	var report browserError
	if json.Unmarshal(body, &report) != nil || (report.App != "lobby" && report.App != "game") || report.Code == "" {
		NoStoreJSON(w, http.StatusBadRequest, ErrorAnswer{Error: "invalid_body"})
		return
	}

	if !s.browserErrorsByClient.Allow(ClientIP(r)) || !s.browserErrors.Allow(everyClient) {
		NoStoreJSON(w, http.StatusTooManyRequests, ErrorAnswer{Error: "too_many_requests"})
		return
	}

	userAgent := r.UserAgent()
	s.logger.Error("browser error", "release", s.cfg.Version, "app", report.App, "code", report.Code, "page", report.Page,
		"error", report.Error, "stack", report.Stack, "user_agent", userAgent[:min(len(userAgent), maxLoggedUserAgent)])
	w.WriteHeader(http.StatusNoContent)
}
