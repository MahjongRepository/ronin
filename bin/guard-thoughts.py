#!/usr/bin/env python3
"""A PreToolUse hook of the coding agents: refuses a shell command that deletes or moves away the shared thoughts/.

Every worktree's thoughts/ links to the main checkout's one, so `rm -rf thoughts/` in any of them empties it for all.
Entries inside it may be deleted by name. It reads the command as text, so it stops slips, not a script that hides them.
"""

import glob
import json
import os
import re
import shlex
import sys
from collections.abc import Iterator
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LINK = ROOT / "thoughts"
REFUSAL = """Refused: this command would delete or move the shared thoughts/ folder ({target}).
All worktrees and the main checkout share it and git does not keep it. Delete only what your work made, by name:
rm -rf thoughts/<folder>/<entry>."""

HEREDOC = re.compile(r"<<-?[ \t]*(['\"]?)(\w+)\1([^\n]*)\n.*?^[ \t]*\2[ \t]*$", re.DOTALL | re.MULTILINE)
ASSIGNMENT = re.compile(r"^([A-Za-z_]\w*)=(.*)$", re.DOTALL)
VARIABLE = re.compile(r"\$(?:\{(\w+)\}|(\w+))")
SEPARATORS = ";&|()\n"
KEYWORDS = {"do", "then", "else", "if", "while", "until", "!", "{", "time"}
WRAPPERS = {"sudo", "env", "command", "exec", "nohup", "nice"}
SHELLS = {"sh", "bash", "zsh", "dash"}
FIND_ACTIONS = {"-delete", "-exec", "-execdir", "-ok", "-okdir"}
FIND_UNSELECTIVE = {"-mindepth", "-maxdepth", "-depth", "-print", "-print0", "-xdev", "-mount", "-type"}


def split_words(command: str) -> list[str]:
    lexer = shlex.shlex(command, posix=True, punctuation_chars=SEPARATORS)
    lexer.whitespace = " \t\r"
    lexer.whitespace_split = True
    lexer.commenters = ""
    return list(lexer)


def read_words(command: str) -> list[str]:
    try:
        return split_words(command)
    except ValueError:
        words: list[str] = []
        for line in command.splitlines():
            try:
                words += split_words(line)
            except ValueError:
                words += line.split()
            words.append("\n")
        return words


def split_commands(command: str) -> Iterator[list[str]]:
    current: list[str] = []
    for word in read_words(HEREDOC.sub(r"\3\n", command.replace("\\\n", " "))):
        if word and all(char in SEPARATORS for char in word):
            yield current
            current = []
        else:
            current.append(word)
    yield current


def expand_word(word: str, variables: dict[str, str]) -> str:
    def value(match: re.Match[str]) -> str:
        name = match[1] or match[2]
        return variables.get(name, os.environ.get(name, match[0]))

    return os.path.expanduser(VARIABLE.sub(value, word))


def is_whole(path: str) -> bool:
    """is_whole tells whether path is thoughts/ itself, this checkout's link or the folder behind it."""
    return os.path.normpath(path) == str(LINK) or os.path.realpath(path) == os.path.realpath(LINK)


def is_above(path: str) -> bool:
    return os.path.realpath(LINK).startswith(os.path.realpath(path).rstrip("/") + "/")


def visible_entries(folder: str) -> set[str]:
    return {entry.name for entry in os.scandir(folder) if not entry.name.startswith(".")}


def takes_all(path: str, *, recursive: bool) -> bool:
    if is_whole(path):
        return True

    if not recursive:
        return False

    if not glob.has_magic(path):
        return is_above(path)

    matches = glob.glob(path)
    if any(is_whole(match) or is_above(match) for match in matches):
        return True

    inside = {os.path.basename(match.rstrip("/")) for match in matches if is_whole(os.path.dirname(match.rstrip("/")))}
    return bool(inside) and inside >= visible_entries(os.path.realpath(LINK))


def has_flag(options: list[str], short: str, long: str) -> bool:
    return any(o == long or (re.match(r"^-[A-Za-z]+$", o) and any(c in o for c in short)) for o in options)


def find_targets(words: list[str]) -> list[str]:
    start = 1
    while start < len(words) and words[start] in {"-L", "-H", "-P"}:
        start += 1
    rest = words[start:]
    count = next((i for i, word in enumerate(rest) if word.startswith("-") or word == "!"), len(rest))
    tests = [word for word in rest[count:] if word.startswith("-")]
    action = next((word for word in tests if word in FIND_ACTIONS), None)
    if action is None or (action != "-delete" and "rm" not in [os.path.basename(word) for word in rest[count:]]):
        return []

    selective = [word for word in tests[: tests.index(action)] if word not in FIND_UNSELECTIVE]
    return [] if selective else rest[:count] or ["."]


def git_clean_target(words: list[str], cwd: str) -> str | None:
    folder, index = cwd, 1
    while index < len(words) and words[index].startswith("-"):
        if words[index] in {"-C", "-c"}:
            if words[index] == "-C" and index + 1 < len(words):
                folder = os.path.join(folder, words[index + 1])
            index += 1
        index += 1
    if words[index : index + 1] != ["clean"]:
        return None

    arguments = words[index + 1 :]
    options = [word for word in arguments if word.startswith("-")]
    if not has_flag(options, "xX", "") or has_flag(options, "n", "--dry-run"):
        return None

    excluded = {i + 1 for i, word in enumerate(arguments) if word in {"-e", "--exclude"}}
    patterns = [arguments[i] for i in excluded if i < len(arguments)]
    patterns += [word.partition("=")[2] for word in options if word.startswith("--exclude=")]
    if any(pattern.strip("/") == LINK.name for pattern in patterns):
        return None

    named = [word for i, word in enumerate(arguments) if i not in excluded and not word.startswith("-")]
    paths = [os.path.join(folder, word) for word in named] or [folder]
    link = os.path.realpath(LINK.parent) + "/thoughts"
    main = os.path.realpath(LINK)
    for path in paths:
        real = os.path.realpath(path)
        if is_whole(path) or any(f"{kept}/".startswith(f"{real}/") for kept in (link, main)):
            return path

    return None


def find_refused(command: str, cwd: str) -> str | None:
    """find_refused returns the target through which command would take the whole of thoughts/, or None."""
    variables: dict[str, str] = {}
    for raw in split_commands(command):
        words = [expand_word(word, variables) for word in raw]
        while words and (words[0] in KEYWORDS | WRAPPERS or ASSIGNMENT.match(words[0])):
            if assigned := ASSIGNMENT.match(words[0]):
                variables[assigned[1]] = assigned[2]
            words = words[1:]
        if not words:
            continue

        name = os.path.basename(words[0])
        options = [word for word in words[1:] if word.startswith("-")]
        paths = [word for word in words[1:] if not word.startswith("-")]
        targets: list[str] = []
        recursive = True
        match name:
            case "cd":
                cwd = os.path.join(cwd, paths[0]) if paths else os.path.expanduser("~")
            case "rm" | "rmdir" | "unlink" | "trash":
                targets, recursive = paths, name == "trash" or has_flag(options, "rR", "--recursive")
            case "mv":
                targets = paths[:-1]
            case "find":
                targets = find_targets(words)
            case "git":
                if target := git_clean_target(words, cwd):
                    return target
            case _ if name in SHELLS and has_flag(options, "c", "") and paths:
                if target := find_refused(paths[0], cwd):
                    return target

        for target in targets:
            if takes_all(os.path.join(cwd, target), recursive=recursive):
                return target

    return None


def main() -> int:
    call = json.load(sys.stdin)
    command = call.get("tool_input", {}).get("command")
    if not isinstance(command, str):
        return 0

    target = find_refused(command, call.get("cwd") or os.getcwd())
    if target is None:
        return 0

    print(REFUSAL.format(target=target), file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
