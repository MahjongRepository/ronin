package shanten

import "github.com/MahjongRepository/ronin/backend/game/internal/engine/tile"

const entryBytes = 4

type groupNumbers struct {
	alone      [fullHandSets + 1]uint32
	besidePair [fullHandSets + 1]uint32
}

func replacementNumber(counts [tile.KindCount]uint8, man manTiles, sets int) int {
	manGroup, pin, sou := man.numbers(counts[0:9]), suitNumbers(counts[9:18]), suitNumbers(counts[18:27])
	honors := honorNumbers(counts[27:34])
	manAndPin := joined(&manGroup, &pin)
	suits := joined(&manAndPin, &sou)
	return int(joinedBesidePair(&suits, &honors, sets))
}

func suitNumbers(counts []uint8) groupNumbers {
	return unpackReplacementNumber(mapEntry(shupaiReplacementNumbers, suitIndex(counts)))
}

func honorNumbers(counts []uint8) groupNumbers {
	return unpackReplacementNumber(mapEntry(zipaiReplacementNumbers, honorIndex(counts)))
}

func suitIndex(counts []uint8) int {
	index, tiles := 0, 0
	for i, count := range (*[len(shupaiHash)]uint8)(counts) {
		tiles += int(count)
		index += int(shupaiHash[i][tiles][count])
	}

	return index
}

func honorIndex(counts []uint8) int {
	index, tiles := 0, 0
	for i, count := range (*[len(zipaiHash)]uint8)(counts) {
		tiles += int(count)
		index += int(zipaiHash[i][tiles][count])
	}

	return index
}

func mapEntry(blob string, index int) uint32 {
	entry := blob[entryBytes*index : entryBytes*index+entryBytes]
	return uint32(entry[0]) | uint32(entry[1])<<8 | uint32(entry[2])<<16 | uint32(entry[3])<<24
}

func unpackReplacementNumber(pack uint32) groupNumbers {
	return groupNumbers{
		alone: [...]uint32{
			0,
			pack & 0b11,
			(pack >> 2) & 0b111,
			(pack >> 5) & 0b1111,
			(pack >> 9) & 0b1111,
		},
		besidePair: [...]uint32{
			(pack >> 13) & 0b11,
			(pack >> 15) & 0b111,
			(pack >> 18) & 0b1111,
			(pack >> 22) & 0b1111,
			(pack >> 26) & 0b1111,
		},
	}
}

func joined(a, b *groupNumbers) groupNumbers {
	as, ap := &a.alone, &a.besidePair
	bs, bp := &b.alone, &b.besidePair
	return groupNumbers{
		alone: [...]uint32{
			0,
			min(as[1], bs[1]),
			min(as[2], as[1]+bs[1], bs[2]),
			min(as[3], as[2]+bs[1], as[1]+bs[2], bs[3]),
			min(as[4], as[3]+bs[1], as[2]+bs[2], as[1]+bs[3], bs[4]),
		},
		besidePair: [...]uint32{
			min(ap[0], bp[0]),
			min(ap[1], ap[0]+bs[1], as[1]+bp[0], bp[1]),
			min(ap[2], ap[1]+bs[1], ap[0]+bs[2], as[2]+bp[0], as[1]+bp[1], bp[2]),
			min(ap[3], ap[2]+bs[1], ap[1]+bs[2], ap[0]+bs[3], as[3]+bp[0], as[2]+bp[1], as[1]+bp[2], bp[3]),
			min(ap[4], ap[3]+bs[1], ap[2]+bs[2], ap[1]+bs[3], ap[0]+bs[4], as[4]+bp[0], as[3]+bp[1], as[2]+bp[2], as[1]+bp[3], bp[4]),
		},
	}
}

func joinedBesidePair(a, b *groupNumbers, sets int) uint32 {
	fewest := min(a.besidePair[sets], b.besidePair[sets])
	for inOne := 1; inOne <= sets; inOne++ {
		inOther := sets - inOne
		fewest = min(fewest, a.besidePair[inOther]+b.alone[inOne], a.alone[inOne]+b.besidePair[inOther])
	}

	return fewest
}
