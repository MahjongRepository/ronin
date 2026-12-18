// Package tileimage draws a row of tiles in extended mpsz notation (docs/architecture.md, Tile images) as a
// standalone SVG from kit.svg, which npm run kit in frontend/game_v2 generates.
package tileimage

import (
	"errors"

	"github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"
)

const (
	MaxTiles         = 40
	MaxNotationBytes = 160

	backMark     = 'x'
	gapMark      = '_'
	sidewaysMark = '-'
	addedMark    = '='
)

var (
	ErrInvalidNotation = errors.New("invalid tile notation")
	ErrTooManyTiles    = errors.New("too many tiles")
)

// Placement is how a tile lies in the row.
type Placement int

const (
	Upright Placement = iota
	Sideways
	Added
)

// Item is one place in the row: a tile, or a gap when Gap is set.
type Item struct {
	Symbol    string
	Placement Placement
	Gap       bool
}

type entry struct {
	item Item
	rank rune
}

type parser struct {
	entries []entry
	pending int
	tiles   int
}

// Parse reads a notation into the row it draws.
func Parse(notation string) ([]Item, error) {
	if len(notation) > MaxNotationBytes {
		return nil, ErrTooManyTiles
	}

	p := parser{}
	for _, character := range notation {
		err := p.read(character)
		if err != nil {
			return nil, err
		}
	}

	if p.pending > 0 || p.tiles == 0 {
		return nil, ErrInvalidNotation
	}

	if p.tiles > MaxTiles {
		return nil, ErrTooManyTiles
	}

	items := make([]Item, len(p.entries))
	for i, e := range p.entries {
		items[i] = e.item
	}

	return items, nil
}

func (p *parser) read(character rune) error {
	switch {
	case isRank(character):
		p.entries = append(p.entries, entry{rank: character})
		p.pending++
		p.tiles++
		return nil
	case isSuit(character):
		return p.closeSuit(character)
	case character == sidewaysMark:
		return p.mark(Sideways)
	case character == addedMark:
		return p.mark(Added)
	case character == backMark && p.pending == 0:
		p.entries = append(p.entries, entry{item: Item{Symbol: BackSymbol}})
		p.tiles++
		return nil
	case character == gapMark && p.pending == 0:
		p.entries = append(p.entries, entry{item: Item{Gap: true}})
		return nil
	}

	return ErrInvalidNotation
}

func (p *parser) closeSuit(suit rune) error {
	if p.pending == 0 {
		return ErrInvalidNotation
	}

	for i := len(p.entries) - p.pending; i < len(p.entries); i++ {
		face, err := tile.ParseTile(string([]rune{p.entries[i].rank, suit}))
		if err != nil {
			return ErrInvalidNotation
		}

		p.entries[i].item.Symbol = face.String()
	}

	p.pending = 0
	return nil
}

// mark sets the placement of the face written just before it, which has none yet; an added
// tile must follow a sideways one.
func (p *parser) mark(placement Placement) error {
	last := len(p.entries) - 1
	if last < 0 || !p.entries[last].isFace() || p.entries[last].item.Placement != Upright {
		return ErrInvalidNotation
	}

	if placement == Added && (last == 0 || !p.entries[last-1].isFace() || p.entries[last-1].item.Placement != Sideways) {
		return ErrInvalidNotation
	}

	p.entries[last].item.Placement = placement
	return nil
}

func (e entry) isFace() bool {
	return e.rank != 0
}

func isRank(character rune) bool {
	return character >= '0' && character <= '9' || character == 'r'
}

func isSuit(character rune) bool {
	switch character {
	case 'm', 'p', 's', 'z', 'h':
		return true
	}

	return false
}
