package playerstats

import (
	"maps"
	"slices"
	"strings"
)

func levelIDs() map[Opponents]string {
	return map[Opponents]string{EasyBots: "ai-easy", MediumBots: "ai-medium", HardBots: "ai-hard"}
}

func LevelIDs() []string {
	return slices.Sorted(maps.Values(levelIDs()))
}

func LevelID(kind Opponents) (id string, isLevel bool) {
	id, isLevel = levelIDs()[kind]
	return id, isLevel
}

func LevelOfName(name string) (level Opponents, isLevel bool) {
	for kind, id := range levelIDs() {
		if strings.EqualFold(name, id) {
			return kind, true
		}
	}

	return "", false
}
