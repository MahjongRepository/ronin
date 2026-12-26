"""Tests of what keeps parallel worktrees apart (worktree-settings.sh) and their shared thoughts/ alive (guard-thoughts.py)."""

import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

BIN = Path(__file__).resolve().parent


def git(folder: Path, *args: str) -> None:
    identity = ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "core.hooksPath=/dev/null"]
    subprocess.run(["git", "-C", str(folder), *identity, *args], check=True, capture_output=True)


class WorktreesTest(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.main = Path(folder.name).resolve() / "ronin"
        (self.main / "bin").mkdir(parents=True)
        for script in ("worktree-settings.sh", "guard-thoughts.py"):
            shutil.copy(BIN / script, self.main / "bin" / script)

        shutil.copy(BIN.parent / "Makefile", self.main / "Makefile")
        (self.main / ".gitignore").write_text("thoughts\n")
        git(self.main, "init", "--quiet")
        git(self.main, "add", ".")
        git(self.main, "commit", "--quiet", "-m", "start")

        for entry in ("plans/old", "screenshots"):
            (self.main / "thoughts" / entry).mkdir(parents=True)

    def add_worktree(self, name: str) -> Path:
        worktree = self.main.parent / name
        git(self.main, "worktree", "add", "--quiet", "--detach", str(worktree))
        self.assertEqual(self.link_thoughts(worktree), 0)
        return worktree

    def link_thoughts(self, worktree: Path) -> int:
        return subprocess.run(["make", "-C", str(worktree), "link-thoughts"], capture_output=True, check=False).returncode

    def read_settings(self, *checkouts: Path) -> list[dict[str, str]]:
        runs = [
            subprocess.Popen([checkout / "bin/worktree-settings.sh"], stdout=subprocess.PIPE, text=True, env={"PATH": "/usr/bin:/bin"})
            for checkout in checkouts
        ]
        outputs = [run.communicate()[0] for run in runs]
        self.assertEqual([run.returncode for run in runs], [0] * len(runs))
        return [dict(line.removeprefix("export ").split("=", 1) for line in out.splitlines()) for out in outputs]

    def is_refused(self, checkout: Path, command: str) -> bool:
        call = {"tool_name": "Bash", "tool_input": {"command": command}, "cwd": str(checkout)}
        done = subprocess.run(
            [checkout / "bin/guard-thoughts.py"], input=json.dumps(call), capture_output=True, text=True, check=False
        )
        self.assertIn(done.returncode, (0, 2), done.stderr)
        return done.returncode == 2

    def test_checkouts_started_together_share_no_port_and_no_name(self) -> None:
        worktrees = [self.add_worktree(f"w{number}") for number in range(6)]

        settings = self.read_settings(self.main, *worktrees)

        values = [value for one in settings for value in one.values()]
        self.assertEqual(len(values), len(set(values)))
        self.assertEqual(settings[0]["LOBBY_PORT"], "8710")
        self.assertEqual(self.read_settings(self.main, *worktrees), settings)

    def test_a_removed_worktree_gives_its_ports_to_the_next(self) -> None:
        first, second = self.add_worktree("first"), self.add_worktree("second")
        freed, kept = [self.read_settings(worktree)[0] for worktree in (first, second)]

        git(self.main, "worktree", "remove", str(first))
        reused = self.read_settings(self.add_worktree("third"))[0]

        self.assertTrue((self.main / "thoughts/plans").is_dir())
        self.assertEqual(reused, freed)
        self.assertEqual(self.read_settings(second)[0], kept)

    def test_settings_loaded_in_one_worktree_do_not_reach_another(self) -> None:
        first, second = self.add_worktree("first"), self.add_worktree("second")
        own = self.read_settings(second)[0]

        both = f'eval "$({first}/bin/worktree-settings.sh)"; LOBBY_PORT=1 {first}/bin/worktree-settings.sh; {second}/bin/worktree-settings.sh'
        output = subprocess.run(["sh", "-c", both], capture_output=True, text=True, check=True).stdout

        self.assertIn("export LOBBY_PORT=1\n", output)
        self.assertTrue(output.endswith("".join(f"export {name}={value}\n" for name, value in own.items())))

    def test_a_separate_thoughts_folder_stops_the_setup(self) -> None:
        worktree = self.main.parent / "w"
        git(self.main, "worktree", "add", "--quiet", "--detach", str(worktree))
        (worktree / "thoughts").mkdir()

        self.assertNotEqual(self.link_thoughts(worktree), 0)
        self.assertFalse(self.is_refused(worktree, "rmdir thoughts"))

    def test_the_guard_refuses_what_takes_all_of_thoughts(self) -> None:
        worktree = self.add_worktree("w")
        shared = self.main / "thoughts"
        for command in (
            "rm -rf thoughts",
            "rm -rf thoughts/",
            "rm thoughts",
            "rm -rf ./thoughts/*",
            "rm -rf {var,thoughts}/*",
            "rm -rf thoughts/*/*",
            "(cd bin && ls) && rm -rf thoughts/",
            "(cd bin; ls); rm -rf thoughts/*",
            "cd bin & rm -rf thoughts/",
            "cd bin && ls; cd -; rm -rf thoughts/",
            'cd "$(git rev-parse --show-toplevel)" && rm -rf thoughts/',
            'rm -rf "$(git rev-parse --show-toplevel)/thoughts/"',
            'rm -rf "$(pwd)/thoughts/"',
            "sudo -n rm -rf thoughts/",
            "timeout 60 rm -rf thoughts/",
            'for d in thoughts/*; do rm -rf "$d"; done',
            "find thoughts/ -mindepth 1 -print0 | xargs -0 rm -rf",
            "ls -d thoughts/* | xargs rm -rf",
            "cd thoughts && ls | xargs rm -rf",
            "# don't keep the old notes\nrm -rf thoughts/*\n# it's empty now\nls",
            "ls # don't\nrm -rf thoughts/* # it's empty now",
            'rm -rf "thoughts/$unset_topic"/*',
            "rm -rf thoughts/ 2>/dev/null",
            "git clean -fdx 2>&1",
            f"rm -rf {shared}",
            f"rm -r -f {self.main}",
            "make test && rm -rf 'thoughts/'",
            "cd bin\nrm -rf ../thoughts/",
            "T=thoughts; rm -rf $T/*",
            "echo it's done\nrm -rf thoughts/",
            "bash -c 'rm -rf thoughts/'",
            "mv thoughts /tmp/away",
            "find thoughts/ -delete",
            "find thoughts/ -mindepth 1 -exec rm -rf {} +",
            f"git -C {self.main} clean -fdx",
            "git clean -fdX",
        ):
            with self.subTest(command=command):
                self.assertTrue(self.is_refused(worktree, command))

        for command in ("rm -rf *", "git clean -fdX -e thoughts", "git clean -fdx -- ':/'", "git clean -fdX > /dev/null"):
            with self.subTest("from the main checkout", command=command):
                self.assertTrue(self.is_refused(self.main, command))

    def test_the_guard_leaves_other_work_alone(self) -> None:
        worktree = self.add_worktree("w")
        self.add_worktree("other")
        for command in (
            "rm -rf thoughts/plans",
            "rm -rf thoughts/plans/*",
            "rm -rf thoughts/scr*",
            "rm -rf thoughts/*/*.png",
            "for n in a b; do rm -rf thoughts/plans/$n; done",
            "find thoughts/ -name '*.png' | xargs rm",
            "ls thoughts/* | xargs wc -l",
            "export topic=plans; rm -rf thoughts/$topic",
            "ls -d thoughts/scr* | while read -r found; do rm -rf thoughts/$found; done",
            'topic=$(ls thoughts | head -1); rm -rf "thoughts/$topic"',
            "echo 'a # b' > thoughts/note.md",
            "cd bin && rm -rf *",
            f"cd {self.main.parent}/other && rm -rf bin/*",
            "find thoughts/ -name '*.png' -delete",
            "find thoughts/ -type f",
            "mv thoughts/plans/old thoughts/plans/new",
            "cp a.md thoughts/",
            "git clean -fd",
            "git clean -fdx backend",
            "git clean -fdx -e thoughts",
            "git commit -m 'never rm -rf thoughts/ again'",
            "cat > note.md <<'END'\nrm -rf thoughts/\nEND\nls",
            "rm -rf ../other",
            "rm -rf var /tmp/thoughts",
        ):
            with self.subTest(command=command):
                self.assertFalse(self.is_refused(worktree, command))


if __name__ == "__main__":
    unittest.main()
