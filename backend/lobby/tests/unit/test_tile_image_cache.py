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


def test_tile_image_cache__when_images_outgrow_the_byte_budget__should_drop_the_oldest_until_they_fit():
    cache = TileImageCache(capacity=10, byte_budget=8)
    cache.put("1m", None, b"aaa")
    cache.put("2m", None, b"bbb")
    cache.put("3m", None, b"cccc")
    cache.put("4m", None, b"x" * 9)

    assert cache.get("1m", None) is None
    assert cache.get("2m", None) == b"bbb"
    assert cache.get("3m", None) == b"cccc"
    assert cache.get("4m", None) is None
