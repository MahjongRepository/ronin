package seating

import "time"

func (s *Seating) RankedDeadline(gameType string) time.Time {
	s.mu.Lock()
	defer s.unlock()

	return s.rankedQueues[gameType].deadline
}

func (s *Seating) ExpireRankedWait(gameType string) (wasRunning bool) {
	s.mu.Lock()
	defer s.unlock()

	q := s.rankedQueues[gameType]
	q.deadline = time.Now()
	return q.timer.Reset(0)
}
