package tileimage_test

import (
	"encoding/xml"
	"errors"
	"io"
	"strings"
	"testing"

	"github.com/MahjongRepository/ronin/backend/game_v2/internal/tileimage"
)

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
