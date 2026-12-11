package wire

type CharacterID uint8

const (
	CharacterYuki    CharacterID = 1
	CharacterHiroshi CharacterID = 2
)

type Character struct {
	ID   CharacterID
	Name string
}

func Characters() [2]Character {
	return [...]Character{
		{ID: CharacterYuki, Name: "yuki"},
		{ID: CharacterHiroshi, Name: "hiroshi"},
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
