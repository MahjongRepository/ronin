package tileimage

import (
	_ "embed"
	"errors"
	"fmt"
	"html"
	"math"
	"regexp"
	"strconv"
	"strings"
)

const BackSymbol = "back"

const (
	tileWidth   = 30
	tileHeight  = 40
	tileSpacing = 1
	gapWidth    = 12

	MinHeight     = 16
	MaxHeight     = 256
	DefaultHeight = 64
)

//go:embed kit.svg
var kitSVG string

var kitSymbolPattern = regexp.MustCompile(`(?m)^<symbol id="t-([^"]+)" .*</symbol>$`)

var ErrMalformedKit = errors.New("tile kit holds no symbol for every tile")

// Kit holds the tile art an image draws from, by kit symbol.
type Kit struct {
	symbols map[string]string
}

// LoadKit reads the embedded kit, failing with ErrMalformedKit unless it holds the back and
// every face.
func LoadKit() (Kit, error) {
	symbols := map[string]string{}
	for _, match := range kitSymbolPattern.FindAllStringSubmatch(kitSVG, -1) {
		symbols[match[1]] = match[0]
	}

	if _, ok := symbols[BackSymbol]; !ok {
		return Kit{}, ErrMalformedKit
	}

	for _, suit := range []string{"m", "p", "s"} {
		for rank := range 10 {
			if _, ok := symbols[strconv.Itoa(rank)+suit]; !ok {
				return Kit{}, ErrMalformedKit
			}
		}
	}

	for rank := 1; rank <= 7; rank++ {
		if _, ok := symbols[strconv.Itoa(rank)+"z"]; !ok {
			return Kit{}, ErrMalformedKit
		}
	}

	return Kit{symbols: symbols}, nil
}

type placed struct {
	symbol string
	x, y   int
	turned bool
}

// Render draws the row as an SVG whose upright tiles are height pixels tall, all on one baseline; every
// symbol it names must be in the kit, as Parse guarantees.
func (k Kit) Render(items []Item, height int, label string) string {
	tiles, width, rowHeight := layOut(items)

	var b strings.Builder
	scale := float64(height) / tileHeight
	fmt.Fprintf(&b, `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="%s" height="%s" viewBox="0 0 %d %d" role="img" aria-label="%s"><defs>`,
		pixels(float64(width)*scale), pixels(float64(rowHeight)*scale), width, rowHeight, html.EscapeString(label))

	defined := map[string]bool{}
	for _, t := range tiles {
		if defined[t.symbol] {
			continue
		}

		defined[t.symbol] = true
		b.WriteString(k.symbols[t.symbol])
	}

	b.WriteString(`</defs>`)
	for _, t := range tiles {
		y := rowHeight - t.y
		if t.turned {
			fmt.Fprintf(&b, `<use href="#t-%s" width="%d" height="%d" transform="translate(%d %d) rotate(90)"/>`,
				t.symbol, tileWidth, tileHeight, t.x+tileHeight, y)
			continue
		}

		fmt.Fprintf(&b, `<use href="#t-%s" x="%d" y="%d" width="%d" height="%d"/>`, t.symbol, t.x, y, tileWidth, tileHeight)
	}

	b.WriteString(`</svg>`)
	return b.String()
}

// layOut places each tile by its left edge and the height of its top above the baseline, and
// measures the row.
func layOut(items []Item) (tiles []placed, width, height int) {
	x := 0
	height = tileHeight
	for _, item := range items {
		switch {
		case item.Gap:
			x += gapWidth
		case item.Placement == Upright:
			x = nextSlot(x, len(tiles) > 0)
			tiles = append(tiles, placed{symbol: item.Symbol, x: x, y: tileHeight})
			x += tileWidth
		case item.Placement == Sideways:
			x = nextSlot(x, len(tiles) > 0)
			tiles = append(tiles, placed{symbol: item.Symbol, x: x, y: tileWidth, turned: true})
			x += tileHeight
		case item.Placement == Added:
			top := 2*tileWidth + tileSpacing
			tiles = append(tiles, placed{symbol: item.Symbol, x: x - tileHeight, y: top, turned: true})
			height = max(height, top)
		}
	}

	return tiles, x, height
}

func nextSlot(x int, afterTile bool) int {
	if afterTile {
		return x + tileSpacing
	}

	return x
}

func pixels(length float64) string {
	return strconv.FormatFloat(math.Round(length*100)/100, 'f', -1, 64)
}
