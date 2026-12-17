#!/bin/bash
set -euo pipefail

if [ $# -lt 2 ] || [ $# -gt 3 ]; then
    echo "usage: $0 VIDEO OUT_DIR [SCENE_THRESHOLD]" >&2
    exit 2
fi
VIDEO=$1
OUT=$2
THRESHOLD=${3:-0.003}

if [ ! -f "$VIDEO" ] || [ ! -r "$VIDEO" ]; then
    echo "$VIDEO is not a readable file" >&2
    exit 1
fi
if ! mkdir "$OUT"; then
    echo "$OUT must not exist yet; pick a new directory" >&2
    exit 1
fi

if ! ffmpeg -hide_banner -nostdin -i "$VIDEO" \
    -vf "select='eq(n,0)+gt(scene,$THRESHOLD)',showinfo,scale=960:-1" \
    -fps_mode vfr "$OUT/frame-%06d.png" 2>"$OUT/ffmpeg.log"; then
    tail -20 "$OUT/ffmpeg.log" >&2
    exit 1
fi

grep -o 'pts_time:[0-9.]*' "$OUT/ffmpeg.log" | cut -d: -f2 >"$OUT/times"
frames=$(find "$OUT" -maxdepth 1 -name 'frame-*.png' | wc -l)
times=$(wc -l <"$OUT/times")
if [ "$frames" -eq 0 ] || [ "$frames" -ne "$times" ]; then
    echo "$frames frames but $times timestamps; see $OUT/ffmpeg.log" >&2
    exit 1
fi
paste -d' ' <(cd "$OUT" && ls frame-*.png) "$OUT/times" >"$OUT/index.txt"
rm "$OUT/times"

rows=$(((frames + 1) / 2))
if ! ffmpeg -hide_banner -nostdin -loglevel error -pattern_type glob -i "$OUT/frame-*.png" \
    -vf "scale=480:-1,tile=2x$rows:padding=4:color=white" -frames:v 1 "$OUT/sheet.png"; then
    echo "contact sheet failed" >&2
    exit 1
fi
echo "$frames frames, index $OUT/index.txt, contact sheet $OUT/sheet.png, ffmpeg log $OUT/ffmpeg.log"
