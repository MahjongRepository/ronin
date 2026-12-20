package tile

const (
	SanmaKindCount   = 27
	SanmaTileIDCount = SanmaKindCount * CopiesPerKind
)

const kindsTwoToEightManMask uint64 = 0x7F << 1

func sanmaKinds() Kinds {
	return Kinds{bits: allKinds().bits &^ kindsTwoToEightManMask}
}

func SanmaTileIDs() [SanmaTileIDCount]TileID {
	var ids [SanmaTileIDCount]TileID
	kinds, next := sanmaKinds(), 0
	for _, id := range AllTileIDs() {
		if kinds.Contains(id.Kind()) {
			ids[next] = id
			next++
		}
	}

	return ids
}
