from collections import OrderedDict

TILE_IMAGE_CACHE_ENTRIES = 1024


class TileImageCache:
    """
    The last ``capacity`` drawn tile images by notation and height; a lookup or a store makes an entry the newest.

    It lives as long as the lobby process, which every release restarts with the game server's new tile kit.
    """

    def __init__(self, capacity: int = TILE_IMAGE_CACHE_ENTRIES) -> None:
        self._capacity = capacity
        self._images: OrderedDict[tuple[str, str | None], bytes] = OrderedDict()

    def get(self, notation: str, height: str | None) -> bytes | None:
        key = (notation, height)
        image = self._images.get(key)
        if image is not None:
            self._images.move_to_end(key)
        return image

    def put(self, notation: str, height: str | None, image: bytes) -> None:
        key = (notation, height)
        self._images[key] = image
        self._images.move_to_end(key)
        if len(self._images) > self._capacity:
            self._images.popitem(last=False)
