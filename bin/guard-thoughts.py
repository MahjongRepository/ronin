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
import subprocess
import sys
from dataclasses import dataclass, field
from itertools import product
from pathlib import Path

LINK = Path(__file__).resolve().parent.parent / "thoughts"
SHARED = os.path.realpath(LINK)
REFUSAL = """Refused: this command would delete or move the shared thoughts/ folder ({target}).
All worktrees and the main checkout share it and git does not keep it. Delete only what your work made, by name:
rm -rf thoughts/<folder>/<entry>."""

HEREDOC = re.compile(r"<<-?[ \t]*(['\"]?)(\w+)\1([^\n]*)\n.*?^[ \t]*\2[ \t]*$", re.DOTALL | re.MULTILINE)
UNREAD = re.compile(
    r"""(?P<kept>\\.|'[^']*'|"(?:\\.|[^"\\])*")
    |(?<![^\s;&|()])\#[^\n]*
    |(?:(?<![^\s;&|()])\d+)?(?:&>>?|<<<|>>|>\||<>|[<>]&?)[ \t]*(?:"[^"]*"|'[^']*'|[^\s;&|()"'])+""",
    re.DOTALL | re.VERBOSE,
)
ASSIGNMENT = re.compile(r"^([A-Za-z_]\w*)=(.*)$", re.DOTALL)
VARIABLE = re.compile(r"\$(?:\{(\w+)\}|(\w+))")
BRACES = re.compile(r"\{([^{}]*,[^{}]*)\}")
TOP_LEVEL = re.compile(r"\$\(\s*git rev-parse --show-toplevel\s*\)")
WORKING_DIRECTORY = re.compile(r"\$\(\s*pwd\s*\)")
SEPARATORS = ";&|()\n"
DECLARATIONS = {"export", "local", "declare", "typeset", "readonly"}
KEYWORDS = {"do", "then", "else", "elif", "if", "while", "until", "!", "{", "time"}
WRAPPERS = {"sudo", "env", "command", "exec", "nohup", "nice", "timeout"}
SHELLS = {"sh", "bash", "zsh", "dash"}
REMOVERS = {"rm", "unlink", "trash"}
WRAPPED = REMOVERS | SHELLS | {"mv", "find", "git", "xargs"}
FIND_ACTIONS = {"-delete", "-exec", "-execdir", "-ok", "-okdir"}
FIND_UNSELECTIVE = {"-mindepth", "-maxdepth", "-depth", "-print", "-print0", "-xdev", "-mount", "-type"}


@dataclass
class Shell:
    cwd: str
    variables: dict[str, list[str]] = field(default_factory=dict)
    previous: str = ""
    outer: list[str] = field(default_factory=list)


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
        pass

    words: list[str] = []
    for line in command.splitlines():
        try:
            words += split_words(line)
        except ValueError:
            words += line.split()

        words.append("\n")

    return words


def split_commands(command: str) -> list[tuple[list[str], str]]:
    """split_commands gives each simple command with the separator that ends it, an empty one at the end.

    Heredoc bodies, comments and redirections are left out.
    """
    text = HEREDOC.sub(r"\3\n", command.replace("\\\n", " "))
    text = UNREAD.sub(lambda match: match["kept"] or " ", text)
    text = WORKING_DIRECTORY.sub("${PWD}", TOP_LEVEL.sub("${TOP_LEVEL}", text))
    commands: list[tuple[list[str], str]] = []
    current: list[str] = []
    for word in read_words(text):
        if word and all(char in SEPARATORS for char in word):
            commands.append((current, word))
            current = []
        else:
            current.append(word)

    return [*commands, (current, "")]


def find_top_level(cwd: str) -> str:
    done = subprocess.run(["git", "-C", cwd, "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=False)
    return done.stdout.strip() or cwd


def read_variable(name: str, shell: Shell) -> list[str]:
    if name == "PWD":
        return [shell.cwd]

    if name == "TOP_LEVEL":
        return [find_top_level(shell.cwd)]

    if name in shell.variables:
        return shell.variables[name]

    return [os.environ.get(name, "")]


def expand_braces(word: str) -> list[str]:
    match = BRACES.search(word)
    if match is None:
        return [word]

    return [
        expanded
        for part in match[1].split(",")
        for expanded in expand_braces(word[: match.start()] + part + word[match.end() :])
    ]


def expand_word(word: str, shell: Shell) -> list[str]:
    names = {match[1] or match[2] for match in VARIABLE.finditer(word)}
    known = {name: read_variable(name, shell) for name in sorted(names)}

    expanded: list[str] = []
    for values in product(*known.values()):
        chosen = dict(zip(known, values, strict=True))
        text = VARIABLE.sub(lambda match, chosen=chosen: chosen[match[1] or match[2]], word)
        expanded += [os.path.expanduser(part) for part in expand_braces(text)]

    return expanded


def is_whole(path: str) -> bool:
    """is_whole tells whether path is thoughts/ itself, this checkout's link or the folder behind it."""
    return os.path.normpath(path) == str(LINK) or os.path.realpath(path) == SHARED


def is_above(path: str) -> bool:
    return SHARED.startswith(os.path.realpath(path).rstrip("/") + "/")


def takes_all(path: str, *, recursive: bool) -> bool:
    if is_whole(path):
        return True

    if not recursive:
        return False

    if not glob.has_magic(path):
        return is_above(path)

    pattern = path.rstrip("/")
    while os.path.basename(pattern) in {"*", "**"} and glob.has_magic(os.path.dirname(pattern)):
        pattern = os.path.dirname(pattern)

    matches = glob.glob(pattern)
    if any(is_whole(match) or is_above(match) for match in matches):
        return True

    inside = {os.path.basename(match) for match in matches if is_whole(os.path.dirname(match))}
    return bool(inside) and inside >= {entry for entry in os.listdir(SHARED) if not entry.startswith(".")}


def has_flag(options: list[str], short: str, long: str = "") -> bool:
    return any(o == long or (re.match(r"^-[A-Za-z]+$", o) and any(c in o for c in short)) for o in options)


def split_options(words: list[str]) -> tuple[list[str], list[str]]:
    options = [word for word in words if word.startswith("-")]
    return options, [word for word in words if not word.startswith("-")]


def list_found(words: list[str], *, piped_to_remover: bool) -> list[str]:
    """list_found gives the folders a find empties: those it walks with no test that selects among their entries."""
    start = 1
    while start < len(words) and words[start] in {"-L", "-H", "-P"}:
        start += 1

    rest = words[start:]
    count = next((i for i, word in enumerate(rest) if word.startswith("-") or word == "!"), len(rest))
    tests, _ = split_options(rest[count:])
    action = next((i for i, word in enumerate(tests) if word in FIND_ACTIONS), len(tests))
    removes = action < len(tests) and (tests[action] == "-delete" or "rm" in map(os.path.basename, rest[count:]))
    if not removes and not piped_to_remover:
        return []

    selective = [word for word in tests[:action] if word not in FIND_UNSELECTIVE]
    return [] if selective else rest[:count] or ["."]


def find_cleaned(words: list[str], cwd: str) -> str | None:
    """find_cleaned returns the path through which a `git clean` of ignored files would take thoughts/, or None."""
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
    options, _ = split_options(arguments)
    if not has_flag(options, "xX") or has_flag(options, "n", "--dry-run"):
        return None

    excluded = {i + 1 for i, word in enumerate(arguments) if word in {"-e", "--exclude"}}
    patterns = [arguments[i] for i in excluded if i < len(arguments)]
    patterns += [word.partition("=")[2] for word in options if word.startswith("--exclude=")]
    if not has_flag(options, "X") and any(pattern.lstrip("/") == LINK.name for pattern in patterns):
        return None

    named = [word for i, word in enumerate(arguments) if i not in excluded and not word.startswith("-")]
    for path in named or ["."]:
        whole_tree = path.startswith(":") or glob.has_magic(path)
        real = os.path.realpath(find_top_level(folder) if whole_tree else os.path.join(folder, path))
        if is_whole(real) or any(f"{kept}/".startswith(f"{real}/") for kept in (str(LINK), SHARED)):
            return path

    return None


def change_folder(paths: list[str], options: list[str], shell: Shell) -> None:
    target = paths[0] if paths else os.path.expanduser("~")
    if "-" in options:
        target = shell.previous or shell.cwd

    moved = os.path.normpath(os.path.join(shell.cwd, target))
    if os.path.isdir(moved):
        shell.previous, shell.cwd = shell.cwd, moved


def bind_names(words: list[str], shell: Shell) -> list[str]:
    """bind_names records the variables a command sets and returns the words from its name on."""
    while words and (words[0] in KEYWORDS | WRAPPERS or ASSIGNMENT.match(words[0])):
        if assigned := ASSIGNMENT.match(words[0]):
            shell.variables[assigned[1]] = [assigned[2]]

        start = 1
        if words[0] in WRAPPERS:
            start = next((i for i, word in enumerate(words) if os.path.basename(word) in WRAPPED), len(words))

        words = words[start:]

    if words and words[0] in DECLARATIONS:
        for assigned in filter(None, map(ASSIGNMENT.match, words[1:])):
            shell.variables[assigned[1]] = [assigned[2]]

    if words[:1] == ["read"]:
        for name in split_options(words[1:])[1]:
            shell.variables[name] = [f"${name}"]

    if words[:1] == ["for"] and words[2:3] == ["in"]:
        shell.variables[words[1]] = words[3:]

    return words


def find_target(words: list[str], piped: list[str], shell: Shell) -> str | None:
    """find_target returns the target through which one simple command would take the whole of thoughts/, or None."""
    name = os.path.basename(words[0])
    options, paths = split_options(words[1:])
    targets: list[str] = []
    recursive = True
    if name == "cd":
        change_folder(paths, options, shell)
    elif name in REMOVERS:
        targets, recursive = paths, name == "trash" or has_flag(options, "rR", "--recursive")
    elif name == "mv":
        targets = paths[:-1]
    elif name == "find":
        targets = list_found(words, piped_to_remover=False)
    elif name == "xargs" and piped and REMOVERS & set(map(os.path.basename, paths)):
        listed = split_options(piped[1:])[1]
        match os.path.basename(piped[0]):
            case "find":
                targets = list_found(piped, piped_to_remover=True)
            case "ls":
                targets = listed or ["."]
            case _:
                targets = listed
    elif name == "git":
        return find_cleaned(words, shell.cwd)
    elif name in SHELLS and has_flag(options, "c") and paths:
        return find_refused(paths[0], shell.cwd)

    return next((t for t in targets if t and takes_all(os.path.join(shell.cwd, t), recursive=recursive)), None)


def find_refused(command: str, cwd: str) -> str | None:
    shell = Shell(cwd=cwd)
    piped: list[str] = []
    for raw, separator in split_commands(command):
        before = shell.cwd
        words = bind_names([part for word in raw for part in expand_word(word, shell)], shell)
        if words and (target := find_target(words, piped, shell)):
            return target

        if separator.strip() in {"&", "|"}:
            shell.cwd = before

        piped = words if separator.strip() == "|" else []
        for char in separator:
            if char == "(":
                shell.outer.append(shell.cwd)
            elif char == ")" and shell.outer:
                shell.cwd = shell.outer.pop()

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
