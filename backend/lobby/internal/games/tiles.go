package games

import (
	"container/list"
	"sync"
)

const (
	tileImageCacheEntries = 1024
	tileImageCacheBytes   = 64 << 20
)

type tileImageKey struct {
	notation  string
	height    string
	hasHeight bool
}

type tileImageEntry struct {
	key   tileImageKey
	image []byte
}

type tileImageCache struct {
	mu          sync.Mutex
	capacity    int
	byteBudget  int
	storedBytes int
	order       *list.List
	entries     map[tileImageKey]*list.Element
}

func newTileImageCache(capacity, byteBudget int) *tileImageCache {
	return &tileImageCache{
		capacity:   capacity,
		byteBudget: byteBudget,
		order:      list.New(),
		entries:    map[tileImageKey]*list.Element{},
	}
}

func (c *tileImageCache) get(key tileImageKey) ([]byte, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	element, ok := c.entries[key]
	if !ok {
		return nil, false
	}

	c.order.MoveToFront(element)
	return element.Value.(*tileImageEntry).image, true
}

func (c *tileImageCache) put(key tileImageKey, image []byte) {
	if len(image) > c.byteBudget {
		return
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if element, ok := c.entries[key]; ok {
		c.storedBytes -= len(element.Value.(*tileImageEntry).image)
		c.order.Remove(element)
	}

	c.entries[key] = c.order.PushFront(&tileImageEntry{key: key, image: image})
	c.storedBytes += len(image)
	for c.order.Len() > c.capacity || c.storedBytes > c.byteBudget {
		oldest := c.order.Remove(c.order.Back()).(*tileImageEntry)
		delete(c.entries, oldest.key)
		c.storedBytes -= len(oldest.image)
	}
}
