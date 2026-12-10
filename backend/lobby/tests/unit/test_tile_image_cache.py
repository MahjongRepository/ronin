from app.tile_image_cache import TileImageCache


def test_tile_image_cache__when_full__should_drop_the_least_recently_used_image():
    cache = TileImageCache(capacity=2)
    cache.put("1m", None, b"one")
    cache.put("2m", "32", b"two")
    assert cache.get("1m", None) == b"one"

    cache.put("3m", None, b"three")
    assert cache.get("2m", "32") is None
    assert cache.get("1m", None) == b"one"
    assert cache.get("3m", None) == b"three"
