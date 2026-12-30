package seating

import "context"

type admission struct {
	handedToGame bool
}

func (s *Seating) openAdmission(userID string) *admission {
	s.mu.Lock()
	defer s.unlock()

	a := &admission{}
	open := s.admissions[userID]
	if open == nil {
		open = map[*admission]struct{}{}
		s.admissions[userID] = open
	}

	open[a] = struct{}{}
	return a
}

func (s *Seating) closeAdmissionLocked(userID string, a *admission) {
	delete(s.admissions[userID], a)
	if len(s.admissions[userID]) == 0 {
		delete(s.admissions, userID)
	}
}

func (s *Seating) handToGame(userIDs []string) {
	s.mu.Lock()
	defer s.unlock()

	for _, userID := range userIDs {
		for a := range s.admissions[userID] {
			a.handedToGame = true
		}
	}
}

func (s *Seating) takeOutOfRankedQueues(userIDs []string) {
	s.mu.Lock()
	defer s.unlock()

	for _, userID := range userIDs {
		if q, c := s.rankedPlaceLocked(userID); c != nil {
			s.unqueueLocked(q, c)
			refuse(c, alreadyInGame)
		}
	}
}

// admit runs one join of userID: the playing lookup outside the lock, then seat under it, which answers
// the refusal or "" once it placed the user. A start that claimed the user meanwhile refuses the join.
func (s *Seating) admit(ctx context.Context, userID string, seat func() string) string {
	a := s.openAdmission(userID)
	playing := s.gameServer.IsPlaying(ctx, userID)

	s.mu.Lock()
	defer s.unlock()

	s.closeAdmissionLocked(userID, a)
	if playing || a.handedToGame {
		return alreadyInGame
	}

	return seat()
}
