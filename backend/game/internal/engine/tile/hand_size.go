package tile

import "strconv"

type TooManyTilesError struct {
	Count int
}

func (e TooManyTilesError) Error() string {
	return "a hand of " + strconv.Itoa(e.Count) + " tiles, more than 14"
}

type InvalidTileCountError struct {
	Count int
}

func (e InvalidTileCountError) Error() string {
	return "a hand of " + strconv.Itoa(e.Count) + " tiles, a multiple of 3"
}
