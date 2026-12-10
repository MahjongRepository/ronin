from collections import OrderedDict

TILE_IMAGE_CACHE_ENTRIES = 1024
TILE_IMAGE_CACHE_BYTES = 64 * 1024 * 1024


class TileImageCache:
    """
    The most recently drawn tile images by notation and height, at most ``capacity`` of them holding at most
    ``byte_budget`` bytes together; a lookup or a store makes an entry the newest, and the oldest go first.

    It lives as long as the lobby process, which every release restarts with the game server's new tile kit.
    """

    def __init__(self, capacity: int = TILE_IMAGE_CACHE_ENTRIES, byte_budget: int = TILE_IMAGE_CACHE_BYTES) -> None:
        self._capacity = capacity
        self._byte_budget = byte_budget
        self._stored_bytes = 0
        self._images: OrderedDict[tuple[str, str | None], bytes] = OrderedDict()

    def get(self, notation: str, height: str | None) -> bytes | None:
        key = (notation, height)
        image = self._images.get(key)
        if image is not None:
            self._images.move_to_end(key)
        return image

    def put(self, notation: str, height: str | None, image: bytes) -> None:
        if len(image) > self._byte_budget:
            return

        key = (notation, height)
        replaced = self._images.pop(key, None)
        if replaced is not None:
            self._stored_bytes -= len(replaced)
        self._images[key] = image
        self._stored_bytes += len(image)
        while len(self._images) > self._capacity or self._stored_bytes > self._byte_budget:
            _, dropped = self._images.popitem(last=False)
            self._stored_bytes -= len(dropped)
