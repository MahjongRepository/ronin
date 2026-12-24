package engine_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine"
	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

func TestWallHash_WhenARoundIsDealtFromASeed_ShouldMatchTheHashOfASha256Tool(t *testing.T) {
	cases := []struct {
		name        string
		seedPair    string
		roundNumber uint32
		dealer      int
		table       tile.Table
		code        string
		salt        string
		hash        string
	}{
		{
			name: "four players", seedPair: "ab", roundNumber: 0, dealer: 0, table: tile.FourPlayer,
			code: "1m1s2p5p5m4p6s2z7p9p6m7p7p6s6s2m7p8p0s8s6z7z6m8s7s7z6m7z5s4m1z3m9m2s2m5p4p9s2m4z2z1p4z2p3z9m2z6p" +
				"7m5z6p8m1s9s9s9p0m3z3p4p5z7m3m6z7s1m4s4s2z2m9m2s6p1p9s9p5s1z3s7m6p3p3z8p8m8p4z2s4s1p4s1z1p1m2p9p" +
				"6s4m3p9m3m3s1m8m3s5z4m1s4m6z1s2s4p8p3m8s7m1z3z5m8s6m8m2p3p6z0p7s7s5z5m5p4z7z3s5s",
			salt: "92e17812c2b14734ab603945ea30c76d",
			hash: "af8f10ba324bc0de15ed238291ec5c534ef2dc3c7ecbb9ea670236ae1959a85a",
		},
		{
			name: "sanma", seedPair: "cd", roundNumber: 1, dealer: 1, table: tile.ThreePlayer,
			code: "7z9s9p5p7p3p8s0s2z8s9m5p8p6p4p1m9m4s3z3z1s1z1m6z4s7p6z5s2s9p2s5z8p7s6z4z8s4z3s2s5p2z1z7z6s4p6s6s" +
				"2z2s7p7p7s4s9m2p1p7z5z3s4z9p0p7s9m2z6s3z6p2p8p9s4s3p3z4z3s1m1s2p1p7s1z3p4p9s6p1p7z1z1s5s5z9s6z8s" +
				"2p9p8p1m3p5z5s6p1p1s4p3s",
			salt: "961c03e2b9b8122000f7f01f842bc51b",
			hash: "71d4eb41687ccfffd38620859b1decef3c79c7a00056de6c2744750dc197f126",
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			seed, err := engine.ParseSeed(strings.Repeat(c.seedPair, engine.SeedBytes))
			if err != nil {
				t.Fatalf("ParseSeed error = %v", err)
			}

			dealer, ok := tile.NewSeat(c.dealer)
			if !ok {
				t.Fatalf("NewSeat(%d) refused", c.dealer)
			}

			deal := engine.DealRound(seed, c.roundNumber, dealer, c.table)
			wall := slices.Concat(deal.Live, deal.DeadWall)
			salt := engine.WallSalt(seed, c.roundNumber)

			if got := engine.WallCode(wall, tile.AkaDoraEnabled); got != c.code {
				t.Errorf("WallCode = %q, want %q", got, c.code)
			}
			if salt != c.salt {
				t.Errorf("WallSalt = %q, want %q", salt, c.salt)
			}
			if got := engine.WallHash(wall, tile.AkaDoraEnabled, salt); got != c.hash {
				t.Errorf("WallHash = %q, want %q", got, c.hash)
			}
		})
	}
}
