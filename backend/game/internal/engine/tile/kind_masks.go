package tile

const (
	laneCount     = 8
	laneBits      = 8
	fullWords     = KindCount / laneCount
	lanedKinds    = fullWords * laneCount
	lowBitOfLanes = 0x0101010101010101
	topBitShift   = laneBits - 1
	topLaneShift  = (laneCount - 1) * laneBits
	gatherLowBits = 0x0102040810204080
)

// Total returns how many tiles there are.
func (c Counts) Total() int {
	var laneSums uint64
	for word := range fullWords {
		laneSums += c.lanes(word)
	}

	total := int(laneSums * lowBitOfLanes >> topLaneShift)
	for _, count := range c.counts[lanedKinds:] {
		total += int(count)
	}

	return total
}

// AtLeast returns the kinds held n times or more, n from 1 to 4.
func (c Counts) AtLeast(n int) Kinds {
	toTopBit := uint64(1<<topBitShift-n) * lowBitOfLanes
	var mask uint64
	for word := range fullWords {
		reached := (c.lanes(word) + toTopBit) >> topBitShift & lowBitOfLanes
		mask |= reached * gatherLowBits >> topLaneShift << (word * laneCount)
	}

	for kind := lanedKinds; kind < KindCount; kind++ {
		if int(c.counts[kind]) >= n {
			mask |= 1 << kind
		}
	}

	return Kinds{bits: mask}
}

func (c Counts) lanes(word int) uint64 {
	b := c.counts[word*laneCount : word*laneCount+laneCount]
	return uint64(b[0]) | uint64(b[1])<<8 | uint64(b[2])<<16 | uint64(b[3])<<24 |
		uint64(b[4])<<32 | uint64(b[5])<<40 | uint64(b[6])<<48 | uint64(b[7])<<56
}
