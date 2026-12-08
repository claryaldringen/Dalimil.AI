#!/bin/sh
# Dalimil plugin hook: keeps the conversation of a Claude Code session that
# works on a Dalimil chronicle in the chronicle's chat in the app.
#
# Nothing leaves this machine unless the session opened a chronicle
# (open_chronicle) and called a Dalimil tool within the last 120 minutes.
# The check is local: a marker file per session in the plugin's data folder.
#
# Usage: hook.sh prompt|stop|open|close|touch|resume  (hook JSON on stdin)
# Always exits 0 and never blocks Claude Code.

mode="$1"
input=$(cat)

token="${CLAUDE_PLUGIN_OPTION_TOKEN:-}"
url="${CLAUDE_PLUGIN_OPTION_URL:-}"
url="${url%/}"

# Session id from the hook JSON; only plain ids are used as file names.
sid=$(printf '%s' "$input" |
  sed -n 's/.*"session_id"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9_-]*\)".*/\1/p' |
  head -n 1)
[ -n "$sid" ] || exit 0

state="${CLAUDE_PLUGIN_DATA:-$HOME/.claude/plugins/data/dalimil}/sessions"
marker="$state/$sid.live"
saved_prompt="$state/$sid.prompt.json"
TTL_MINUTES=120

is_live() {
  [ -f "$marker" ] && [ -n "$(find "$marker" -mmin -"$TTL_MINUTES" 2>/dev/null)" ]
}

# Sends JSON (from stdin) to the app; prints the app's answer.
send() {
  [ -n "$token" ] && [ -n "$url" ] || return 0
  # Headers go through a config on fd 3, so the token is not visible in the
  # process list.
  # --fail: an error answer is not printed as this hook's output.
  curl -fsS -m "$1" -X POST --config /dev/fd/3 --data-binary @- \
    "$url/api/claude-code/hooks" 2>/dev/null 3<<CONFIG
header = "Authorization: Bearer $token"
header = "Content-Type: application/json"
CONFIG
}

mkdir -p "$state" 2>/dev/null || exit 0

case "$mode" in
  prompt)
    # Kept for open_chronicle later in this turn (stays on this machine).
    printf '%s' "$input" > "$saved_prompt" 2>/dev/null
    if is_live; then
      answer=$(printf '%s' "$input" | send 15)
      case "$answer" in
        \{*) printf '%s\n' "$answer" ;;
      esac
    fi
    ;;
  stop)
    if is_live; then
      printf '%s' "$input" | send 8 >/dev/null
    fi
    rm -f "$saved_prompt"
    ;;
  open)
    if [ -n "$token" ] && [ -n "$url" ]; then
      was_live=no
      is_live && was_live=yes
      touch "$marker"
      printf '%s' "$input" | send 8 >/dev/null
      # The prompt of this turn was not sent yet: send it now.
      if [ "$was_live" = no ] && [ -f "$saved_prompt" ]; then
        send 8 < "$saved_prompt" >/dev/null
      fi
    fi
    ;;
  close)
    rm -f "$marker"
    printf '%s' "$input" | send 8 >/dev/null
    ;;
  touch)
    # -c: never brings back a marker that close removed meanwhile (hooks of
    # one tool call run in parallel).
    if is_live; then touch -c "$marker"; fi
    ;;
  resume)
    rm -f "$marker"
    ;;
esac

exit 0
