package session

import (
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/play"
	"github.com/MahjongRepository/ronin/backend/game/internal/messaging"
)

type claimant string

const (
	claimantSame      claimant = "same_client"
	claimantOther     claimant = "other_client"
	claimantUnclaimed claimant = "unclaimed"
)

// seatClaim is who may hold a seat: the claim that took it last, and the version a newer claim
// must name to take it over. A claim's own retries keep it; an older claim is fenced off for good.
type seatClaim struct {
	version         int
	owner           string
	newestConnOrder uint64
}

func newSeatClaims(players []PlayerSpec) map[string]*seatClaim {
	claims := make(map[string]*seatClaim, len(players))
	for _, spec := range players {
		claims[spec.Ticket] = &seatClaim{}
	}

	return claims
}

// claimantOf says whether claim is the owner's own coming back, or another entry: another tab or
// device, or this one entering anew from the lobby. Tabs sharing one stored claim are one client.
func (c *seatClaim) claimantOf(claim play.Option[messaging.Claim]) claimant {
	switch {
	case !claim.OK:
		return claimantUnclaimed
	case claim.Value.ID == c.owner:
		return claimantSame
	}

	return claimantOther
}

// take reports whether claim may hold the seat, making it the owner when it names the current version.
// No claim, a bot's, binds only an unowned seat; an owner's on an older socket than its last is late.
func (c *seatClaim) take(claim play.Option[messaging.Claim], connOrder uint64) bool {
	switch {
	case !claim.OK:
		return c.owner == ""
	case claim.Value.ID == c.owner && connOrder < c.newestConnOrder:
		return false
	case claim.Value.ID == c.owner:
		c.newestConnOrder = connOrder
		return true
	case c.owner != "" && claim.Value.SeatVersion != c.version:
		return false
	}

	c.owner = claim.Value.ID
	c.version++
	c.newestConnOrder = connOrder
	return true
}
