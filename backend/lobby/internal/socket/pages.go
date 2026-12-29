package socket

import (
	"net/http"
	"sync"
)

const pageIDLimit = 64

// pages knows which page of each user last took a place (a table, a game). A page that slept or was cut off
// comes back by itself, and must not take the place from the page its user went on with.
type pages struct {
	mu     sync.Mutex
	newest map[string]string
}

// TakePlace notes that the user's place went to the page pageID, "" for one that holds no socket here.
func (s *Server) TakePlace(userID, pageID string) {
	s.pages.mu.Lock()
	defer s.pages.mu.Unlock()

	s.pages.newest[userID] = pageID
}

// IsLeftBehind reports whether c is a page coming back by itself after another page took its user's place.
func (s *Server) IsLeftBehind(c *Conn) bool {
	s.pages.mu.Lock()
	defer s.pages.mu.Unlock()

	newest, known := s.pages.newest[c.Principal.UserID]
	return known && c.IsReturning && newest != c.PageID
}

func (c *Conn) readPage(r *http.Request) {
	query := r.URL.Query()
	c.PageID = query.Get("page")
	if len(c.PageID) > pageIDLimit {
		c.PageID = ""
	}

	c.IsReturning = c.PageID != "" && query.Has("returning")
}
