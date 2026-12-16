import subprocess
from unittest.mock import patch

import app.server.build_info as build_info_module


class TestGitShortSha:
    def test_git_short_sha__when_git_not_found__should_return_dev(self):
        with patch("subprocess.check_output", side_effect=FileNotFoundError):
            assert build_info_module._git_short_sha() == "dev"

    def test_git_short_sha__when_git_fails__should_return_dev(self):
        with patch(
            "subprocess.check_output",
            side_effect=subprocess.CalledProcessError(128, "git"),
        ):
            assert build_info_module._git_short_sha() == "dev"
