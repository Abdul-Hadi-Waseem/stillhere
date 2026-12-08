#!/bin/bash
# Claude Code status line: your own status line first (if you had one), then one line from StillHere.app. Claude Code runs
# this every second and cancels it if it is slow, so your own status line is refreshed in the background (at most every
# MAX_AGE seconds per session) and its last result is shown.
DIR=$(cd "$(dirname "$0")" && pwd)
PREVIOUS="$DIR/previous-statusline.json"   # written by the installer
CACHE="$DIR/cache"
MAX_AGE=5
STUCK_AFTER=20   # a run cancelled at the wrong moment leaves its lock behind
age() { echo $(( $(date +%s) - $(stat -f %m "$1" 2>/dev/null || echo 0) )); }

if [[ "$1" == --refresh ]]; then   # background part
  out=$2
  cmd=$(plutil -extract statusLine.command raw -o - "$PREVIOUS" 2>/dev/null) &&
    /bin/bash -c "$cmd" < "$out.in" > "$out.new" 2>/dev/null
  [[ -f "$out.new" ]] && mv "$out.new" "$out"
  rm -f "$out.in"; rmdir "$out.lock" 2>/dev/null
  find "$CACHE" -mindepth 1 -mmin +60 -delete 2>/dev/null   # closed sessions
  exit 0
fi

input=$(cat)
if [[ -z "$STILLHERE_PREVIEW" ]] && plutil -extract statusLine.command raw -o /dev/null "$PREVIOUS" >/dev/null 2>&1; then
  session=default
  [[ "$input" =~ \"session_id\"[[:space:]]*:[[:space:]]*\"([A-Za-z0-9_-]+)\" ]] && session=${BASH_REMATCH[1]}
  out="$CACHE/$session"
  mkdir -p "$CACHE"
  [[ -s "$out" ]] && printf "%s\n" "$(cat "$out")"
  [[ -d "$out.lock" ]] && (( $(age "$out.lock") > STUCK_AFTER )) && rmdir "$out.lock" 2>/dev/null
  if (( $(age "$out") >= MAX_AGE )) && mkdir "$out.lock" 2>/dev/null; then
    printf '%s' "$input" > "$out.in"
    # setsid: keeps going when Claude Code cancels this run
    /usr/bin/perl -MPOSIX=setsid -e 'setsid(); exec @ARGV' "$DIR/statusline.sh" --refresh "$out" </dev/null >/dev/null 2>&1 &
  fi
fi

STILLHERE_DIR="$DIR" exec "$DIR/StillHere.app/Contents/MacOS/StillHere" line --color --link --width $(( ${COLUMNS:-100} - 4 ))
