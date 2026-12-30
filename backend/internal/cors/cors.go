package cors

import (
	"net/http"
	"slices"
	"strings"
)

const (
	allowMethods  = "GET, POST"
	maxAge        = "600"
	anyOrigin     = "*"
	preflightVary = "Origin, Access-Control-Request-Method, Access-Control-Request-Headers, " +
		"Access-Control-Request-Private-Network"
)

func safelistedHeaders() []string {
	return []string{"Accept", "Accept-Language", "Content-Language", "Content-Type"}
}

type handler struct {
	origins      []string
	allowsAny    bool
	allowHeaders []string
	next         http.Handler
}

func New(origins, extraHeaders []string, next http.Handler) http.Handler {
	return handler{
		origins: origins, allowsAny: slices.Contains(origins, anyOrigin),
		allowHeaders: slices.Concat(safelistedHeaders(), extraHeaders), next: next,
	}
}

func (c handler) allows(origin string) bool {
	return c.allowsAny || slices.Contains(c.origins, origin)
}

func (c handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	origin := r.Header.Get("Origin")
	switch {
	case origin == "":
	case r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "":
		c.preflight(w, r, origin)
		return
	case c.allowsAny:
		w.Header().Set("Access-Control-Allow-Origin", anyOrigin)
		w.Header().Add("Vary", "Origin")
	case c.allows(origin):
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Add("Vary", "Origin")
	default:
		w.Header().Add("Vary", "Origin")
	}

	c.next.ServeHTTP(w, r)
}

func (c handler) preflight(w http.ResponseWriter, r *http.Request, origin string) {
	h := w.Header()
	h.Set("Vary", preflightVary)
	h.Set("Access-Control-Allow-Methods", allowMethods)
	h.Set("Access-Control-Max-Age", maxAge)
	h.Set("Access-Control-Allow-Headers", strings.Join(c.allowHeaders, ", "))

	var failures []string
	switch {
	case c.allowsAny:
		h.Set("Access-Control-Allow-Origin", anyOrigin)
	case c.allows(origin):
		h.Set("Access-Control-Allow-Origin", origin)
	default:
		failures = append(failures, "origin")
	}

	method := r.Header.Get("Access-Control-Request-Method")
	if method != http.MethodGet && method != http.MethodPost {
		failures = append(failures, "method")
	}

	if !c.allowsHeaders(r.Header.Get("Access-Control-Request-Headers")) {
		failures = append(failures, "headers")
	}

	if r.Header.Get("Access-Control-Request-Private-Network") != "" {
		failures = append(failures, "private-network")
	}

	h.Set("Content-Type", "text/plain; charset=utf-8")
	if len(failures) > 0 {
		w.WriteHeader(http.StatusBadRequest)
		_, _ = w.Write([]byte("Disallowed CORS " + strings.Join(failures, ", ")))
		return
	}

	_, _ = w.Write([]byte("OK"))
}

func (c handler) allowsHeaders(requested string) bool {
	if requested == "" {
		return true
	}

	for header := range strings.SplitSeq(requested, ",") {
		name := strings.TrimSpace(header)
		if !slices.ContainsFunc(c.allowHeaders, func(allowed string) bool { return strings.EqualFold(allowed, name) }) {
			return false
		}
	}

	return true
}
