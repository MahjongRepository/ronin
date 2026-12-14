from pathlib import Path

from markupsafe import Markup

from app.i18n import Locale
from app.views.game_client import GamePageText, localize_game_page

_GAME_CLIENT_SOURCE_PAGE = Path(__file__).resolve().parents[4] / "frontend" / "game_v2" / "index.html"


def test_localize_game_page__when_given_the_game_clients_own_page__should_stamp_its_language_and_loading_line():
    page = localize_game_page(
        _GAME_CLIENT_SOURCE_PAGE.read_text(encoding="utf-8"),
        GamePageText(locale=Locale.RU, loading=Markup("Загрузка…")),
    )

    assert '<html lang="ru"' in page
    assert '<div id="page-loader" data-loading="Загрузка…"></div>' in page


def test_localize_game_page__when_the_anchors_are_missing__should_serve_the_page_as_it_is():
    page = '<html lang="ja"><div id="page-loader" class="x"></div>'

    assert localize_game_page(page, GamePageText(locale=Locale.RU, loading=Markup("Загрузка…"))) == page
