package seating

import "time"

func (s *Seating) ExpireRankedWait(gameType string) (wasRunning bool) {
	s.mu.Lock()
	defer s.unlock()

	q := s.rankedQueues[gameType]
	q.deadline = time.Now()
	return q.timer.Reset(0)
}
