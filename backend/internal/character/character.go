package character

type ID uint8

const (
	Yuki    ID = 1
	Hiroshi ID = 2
)

type Character struct {
	ID       ID
	Name     string
	Stickers int
}

func All() [2]Character {
	return [...]Character{
		{ID: Yuki, Name: "yuki", Stickers: 6},
		{ID: Hiroshi, Name: "hiroshi", Stickers: 6},
	}
}

func IsKnown(id int) bool {
	for _, c := range All() {
		if int(c.ID) == id {
			return true
		}
	}

	return false
}

func IsKnownSticker(id ID, sticker int) bool {
	for _, c := range All() {
		if c.ID == id {
			return sticker >= 1 && sticker <= c.Stickers
		}
	}

	return false
}
