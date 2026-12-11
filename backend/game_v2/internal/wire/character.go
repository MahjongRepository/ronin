package wire

type CharacterID uint8

const (
	CharacterYuki    CharacterID = 1
	CharacterHiroshi CharacterID = 2
)

type Character struct {
	ID       CharacterID
	Name     string
	Stickers int
}

func Characters() [2]Character {
	return [...]Character{
		{ID: CharacterYuki, Name: "yuki", Stickers: 6},
		{ID: CharacterHiroshi, Name: "hiroshi", Stickers: 6},
	}
}

func IsKnownCharacter(id int) bool {
	for _, c := range Characters() {
		if int(c.ID) == id {
			return true
		}
	}

	return false
}

func IsKnownSticker(character CharacterID, sticker int) bool {
	for _, c := range Characters() {
		if c.ID == character {
			return sticker >= 1 && sticker <= c.Stickers
		}
	}

	return false
}
