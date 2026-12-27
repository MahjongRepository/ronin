#!/usr/bin/env python3
import argparse
import bisect
import collections
import gzip
import itertools
import json
import re
import sys
from collections.abc import Iterable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

STYLE_AND_LAYOUT = {"UpdateLayoutTree", "Layout", "PrePaint", "HitTest"}
PAINT = {"Paint", "Layerize", "Commit"}
COLLECTIONS = {"MinorGC", "MajorGC"}
SPAN_GROUPS = ({"RunTask"}, STYLE_AND_LAYOUT, PAINT, COLLECTIONS)
TIMED = set().union(*SPAN_GROUPS)
FRAME_EVENTS = {"TracingStartedInBrowser", "FrameCommittedInBrowser"}
WANTED = {"thread_name", "Profile", "ProfileChunk", "UpdateCounters", *TIMED, *FRAME_EVENTS}
EVENT_START = '{"args"'
METADATA_START = '],"metadata":'
MAIN_THREAD = "CrRendererMain"
MARK_CATEGORY = "blink.user_timing"
DEAL_MARK = re.compile(r"^(East|South|West|North) \d, honba \d+$")
EVENT_NAME = re.compile(r'"name":"([^"]*)"')

LONG_TASK_US = 50_000
LISTED_TASKS = 15
LISTED_FUNCTIONS = 25
PSEUDO_FUNCTIONS = {"(root)", "(program)", "(idle)"}

Thread = tuple[int, int]
Span = tuple[str, float, float]
LongTask = tuple[float, float, float]
FunctionTimes = collections.Counter[str]


class TraceError(Exception):
    pass


@dataclass
class Trace:
    main_threads: set[Thread] = field(default_factory=set)
    page_pids: set[int] = field(default_factory=set)
    start: float = float("inf")
    end: float = 0
    spans: dict[Thread, list[Span]] = field(default_factory=lambda: collections.defaultdict(list))
    long_tasks: dict[Thread, list[LongTask]] = field(default_factory=lambda: collections.defaultdict(list))
    counters: dict[int, list[tuple[float, dict[str, int]]]] = field(
        default_factory=lambda: collections.defaultdict(list)
    )
    deals: list[tuple[float, str]] = field(default_factory=list)
    profiles: dict[tuple[int, str], Thread] = field(default_factory=dict)
    chunks: dict[tuple[int, str], list[tuple[float, dict[str, Any]]]] = field(
        default_factory=lambda: collections.defaultdict(list)
    )

    def add(self, event: dict[str, Any]) -> None:
        name, thread = event["name"], (event["pid"], event["tid"])
        if name == "thread_name":
            if event["args"]["name"] == MAIN_THREAD:
                self.main_threads.add(thread)

            return

        at = event["ts"]
        self.start = min(self.start, at)
        self.end = max(self.end, at + event.get("dur", 0))
        if name in TIMED:
            if "dur" in event:
                self.spans[thread].append((name, at, event["dur"]))
                if name == "RunTask" and event["dur"] >= LONG_TASK_US:
                    self.long_tasks[thread].append((event["dur"], at, event.get("tdur", 0)))
        elif name == "UpdateCounters":
            self.counters[event["pid"]].append((at, event["args"]["data"]))
        elif name == "Profile":
            self.profiles[event["pid"], event["id"]] = thread
        elif name == "ProfileChunk":
            self.chunks[event["pid"], event["id"]].append((at, event["args"]["data"]))
        elif name in FRAME_EVENTS:
            data = event["args"]["data"]
            self.page_pids.update(frame["processId"] for frame in data.get("frames", [data]) if "processId" in frame)
        elif DEAL_MARK.match(name):
            self.deals.append((at, name))

    def is_page(self, thread: Thread) -> bool:
        return thread in self.main_threads and thread[0] in self.page_pids


@dataclass
class Section:
    name: str
    start: float
    end: float
    busy_us: float = 0
    layout_us: float = 0
    paint_us: float = 0
    collection_us: float = 0
    long_tasks: int = 0
    longest_us: float = 0
    smallest_heap: int | None = None
    nodes: int | None = None
    listeners: int | None = None

    def add_span(self, name: str, duration: float) -> None:
        if name == "RunTask":
            self.busy_us += duration
            self.longest_us = max(self.longest_us, duration)
            self.long_tasks += duration >= LONG_TASK_US
        elif name in STYLE_AND_LAYOUT:
            self.layout_us += duration
        elif name in PAINT:
            self.paint_us += duration
        else:
            self.collection_us += duration

    def add_counters(self, data: dict[str, int]) -> None:
        heap = data["jsHeapSizeUsed"]
        self.smallest_heap = heap if self.smallest_heap is None else min(self.smallest_heap, heap)
        self.nodes = data["nodes"]
        self.listeners = data["jsEventListeners"]


def read_lines(path: Path) -> Iterator[str]:
    with path.open("rb") as raw:
        is_gzip = raw.read(2) == b"\x1f\x8b"

    with gzip.open(path, "rt") if is_gzip else path.open() as lines:
        yield from lines


def read_trace(path: Path) -> Trace:
    """read_trace reads a trace of one event a line, as Chrome's tracing writes it, without holding it whole."""
    trace = Trace()
    decoder = json.JSONDecoder()
    for line in read_lines(path):
        if not line.startswith(EVENT_START):
            continue

        if MARK_CATEGORY in line or any(name in WANTED for name in EVENT_NAME.findall(line)):
            event, _ = decoder.raw_decode(line)
            trace.add(event)

    if not trace.page_pids:
        raise TraceError(f"{path} holds no page: not a trace of Chrome's, or not one event a line")

    return trace


def list_outer_spans(spans: list[Span]) -> Iterator[Span]:
    """list_outer_spans leaves out a span inside another of its group, whose time the outer one already holds."""
    for group in SPAN_GROUPS:
        outer_end = 0.0
        for name, at, duration in sorted(spans, key=lambda span: (span[1], -span[2])):
            if name in group and at >= outer_end:
                outer_end = at + duration
                yield name, at, duration


def split_rounds(trace: Trace) -> list[Section]:
    bounds = [(trace.start, "before the first deal" if trace.deals else "all"), *sorted(trace.deals)]
    ends = [at for at, _ in bounds[1:]] + [trace.end]
    sections = [Section(name=name, start=at, end=end) for (at, name), end in zip(bounds, ends, strict=True)]
    starts = [section.start for section in sections]
    for thread, spans in trace.spans.items():
        if trace.is_page(thread):
            for name, at, duration in list_outer_spans(spans):
                sections[bisect.bisect_right(starts, at) - 1].add_span(name, duration)

    counters = [counter for pid in trace.page_pids for counter in trace.counters[pid]]
    for at, data in sorted(counters, key=lambda counter: counter[0]):
        sections[bisect.bisect_right(starts, at) - 1].add_counters(data)

    return sections


def name_function(frame: dict[str, Any]) -> str:
    name = frame["functionName"] or "(anonymous)"
    if not frame.get("url"):
        return name

    file = frame["url"].rsplit("/", 1)[-1] or frame["url"]
    return f"{name} {file}:{frame.get('lineNumber', 0) + 1}:{frame.get('columnNumber', 0) + 1}"


def count_profile_time(chunks: Iterable[dict[str, Any]]) -> tuple[FunctionTimes, FunctionTimes]:
    """count_profile_time credits each stretch between two samples to the earlier one; Chrome writes them unordered."""
    functions: dict[int, str] = {}
    stacks: dict[int, frozenset[str]] = {}
    samples: list[tuple[float, int]] = []
    at = 0.0
    for chunk in chunks:
        profile = chunk.get("cpuProfile", {})
        for node in profile.get("nodes", ()):
            function = name_function(node["callFrame"])
            functions[node["id"]] = function
            stacks[node["id"]] = stacks.get(node.get("parent"), frozenset()) | {function}

        for node_id, delta in zip(profile.get("samples", ()), chunk.get("timeDeltas", ()), strict=True):
            at += delta
            samples.append((at, node_id))

    own: FunctionTimes = collections.Counter()
    total: FunctionTimes = collections.Counter()
    for (start, node_id), (end, _) in itertools.pairwise(sorted(samples)):
        own[functions[node_id]] += end - start
        total.update(dict.fromkeys(stacks[node_id], end - start))

    return own, total


def count_function_time(trace: Trace) -> tuple[FunctionTimes, FunctionTimes]:
    own: FunctionTimes = collections.Counter()
    total: FunctionTimes = collections.Counter()
    for key, thread in trace.profiles.items():
        if trace.is_page(thread):
            chunks = sorted(trace.chunks[key], key=lambda chunk: chunk[0])
            profile_own, profile_total = count_profile_time(data for _, data in chunks)
            own.update(profile_own)
            total.update(profile_total)

    for name in PSEUDO_FUNCTIONS:
        own.pop(name, None)
        total.pop(name, None)

    return own, total


def format_sections(sections: list[Section]) -> list[str]:
    lines = [
        "| part | starts s | lasts s | main thread busy | style and layout ms | paint ms | GC ms | tasks over 50 ms "
        "| longest ms | smallest heap MB | nodes | listeners |",
        "|---|" + "---:|" * 11,
    ]
    origin = sections[0].start
    for section in sections:
        length = max(section.end - section.start, 1)
        heap = "-" if section.smallest_heap is None else f"{section.smallest_heap / 1e6:.1f}"
        lines.append(
            f"| {section.name} | {(section.start - origin) / 1e6:.1f} | {length / 1e6:.1f} "
            f"| {section.busy_us / length:.1%} | {section.layout_us / 1000:.0f} | {section.paint_us / 1000:.0f} "
            f"| {section.collection_us / 1000:.0f} | {section.long_tasks} | {section.longest_us / 1000:.0f} | {heap} "
            f"| {'-' if section.nodes is None else section.nodes} "
            f"| {'-' if section.listeners is None else section.listeners} |"
        )

    return lines


def format_long_tasks(trace: Trace) -> list[str]:
    tasks = [task for thread, long_tasks in trace.long_tasks.items() if trace.is_page(thread) for task in long_tasks]
    if not tasks:
        return ["No task ran 50 ms or longer."]

    longest = sorted(tasks, reverse=True)[:LISTED_TASKS]
    return [
        f"The longest {len(longest)} of {len(tasks)}:",
        "",
        "| starts s | lasts ms | on the CPU ms |",
        "|---:|---:|---:|",
        *(
            f"| {(at - trace.start) / 1e6:.3f} | {duration / 1000:.0f} | {cpu / 1000:.0f} |"
            for duration, at, cpu in longest
        ),
    ]


def format_functions(times: collections.Counter[str]) -> list[str]:
    rows = [f"| {duration / 1000:.0f} | `{name}` |" for name, duration in times.most_common(LISTED_FUNCTIONS)]
    return ["| ms | function |", "|---:|---|", *rows]


def summarize(path: Path) -> str:
    trace = read_trace(path)
    own, total = count_function_time(trace)
    parts = {
        "The page's main thread": format_sections(split_rounds(trace)),
        "Long tasks": format_long_tasks(trace),
        "Functions by their own time": format_functions(own),
        "Functions by total time, callees included": format_functions(total),
    }
    return "\n\n".join("\n".join([f"## {title}", "", *lines]) for title, lines in parts.items()) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="Summarize a Chrome performance trace of a ronin page as Markdown.")
    parser.add_argument("trace", type=Path)
    args = parser.parse_args()
    try:
        print(summarize(args.trace), end="")
    except (OSError, TraceError) as err:
        print(err, file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
