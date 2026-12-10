package tileimage_test

import (
	"encoding/xml"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/google/go-cmp/cmp"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/tileimage"
)

type renderedUse struct {
	Href      string `xml:"href,attr"`
	X         string `xml:"x,attr"`
	Y         string `xml:"y,attr"`
	Transform string `xml:"transform,attr"`
}

type renderedSymbol struct {
	ID string `xml:"id,attr"`
}

type renderedImage struct {
	Width   string           `xml:"width,attr"`
	Height  string           `xml:"height,attr"`
	ViewBox string           `xml:"viewBox,attr"`
	Label   string           `xml:"aria-label,attr"`
	Symbols []renderedSymbol `xml:"defs>symbol"`
	Uses    []renderedUse    `xml:"use"`
}

func render(t *testing.T, notation string, height int) renderedImage {
	t.Helper()
	kit, err := tileimage.LoadKit()
	if err != nil {
		t.Fatalf("LoadKit() error = %v", err)
	}

	items, err := tileimage.Parse(notation)
	if err != nil {
		t.Fatalf("Parse(%q) error = %v", notation, err)
	}

	var image renderedImage
	err = xml.NewDecoder(strings.NewReader(kit.Render(items, height, notation))).Decode(&image)
	if err != nil {
		t.Fatalf("decode the image of %q: %v", notation, err)
	}

	return image
}

func TestRender_WhenTheRowHoldsAnAddedKan_ShouldStackItOnTheSidewaysTileAndRaiseTheRow(t *testing.T) {
	got := render(t, "1m_33-3=3p", 40)

	want := renderedImage{
		Width:   "145",
		Height:  "61",
		ViewBox: "0 0 145 61",
		Label:   "1m_33-3=3p",
		Symbols: []renderedSymbol{{ID: "t-1m"}, {ID: "t-3p"}},
		Uses: []renderedUse{
			{Href: "#t-1m", X: "0", Y: "21"},
			{Href: "#t-3p", X: "43", Y: "21"},
			{Href: "#t-3p", Transform: "translate(114 31) rotate(90)"},
			{Href: "#t-3p", Transform: "translate(114 0) rotate(90)"},
			{Href: "#t-3p", X: "115", Y: "21"},
		},
	}
	if diff := cmp.Diff(want, got); diff != "" {
		t.Errorf("Render mismatch (-want +got):\n%s", diff)
	}
}

func TestRender_WhenAHeightIsNamed_ShouldScaleTheImageSoAnUprightTileIsThatTall(t *testing.T) {
	got := render(t, "x1z", 64)

	if got.Width != "97.6" || got.Height != "64" || got.ViewBox != "0 0 61 40" {
		t.Errorf("Render size = %s x %s over %s, want 97.6 x 64 over 0 0 61 40", got.Width, got.Height, got.ViewBox)
	}
}

func TestRender_WhenTheRowHoldsEveryTile_ShouldBindEveryNamespacePrefixItsArtUses(t *testing.T) {
	kit, err := tileimage.LoadKit()
	if err != nil {
		t.Fatalf("LoadKit() error = %v", err)
	}

	notation := "0123456789m0123456789p0123456789s1234567z_x"
	items, err := tileimage.Parse(notation)
	if err != nil {
		t.Fatalf("Parse(%q) error = %v", notation, err)
	}

	decoder := xml.NewDecoder(strings.NewReader(kit.Render(items, 40, notation)))
	for {
		token, tokenErr := decoder.Token()
		if errors.Is(tokenErr, io.EOF) {
			return
		}

		if tokenErr != nil {
			t.Fatalf("decode the image: %v", tokenErr)
		}

		element, ok := token.(xml.StartElement)
		if !ok {
			continue
		}

		for _, name := range append([]xml.Name{element.Name}, attributeNames(element.Attr)...) {
			if name.Space != "" && name.Space != "xmlns" && !strings.Contains(name.Space, "://") {
				t.Fatalf("<%s> uses the unbound prefix %s:%s", element.Name.Local, name.Space, name.Local)
			}
		}
	}
}

func attributeNames(attributes []xml.Attr) []xml.Name {
	names := make([]xml.Name, len(attributes))
	for i, attribute := range attributes {
		names[i] = attribute.Name
	}

	return names
}
