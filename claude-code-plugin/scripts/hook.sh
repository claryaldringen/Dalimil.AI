#!/bin/sh
# Dalimil plugin hook: keeps the conversation of a Claude Code session that
# works on a Dalimil chronicle in the chronicle's chat in the app.
#
# Nothing leaves this machine unless the session opened a chronicle
# (open_chronicle) and called a Dalimil tool on it within the last 120
# minutes. The check is local: a marker file per session in the plugin's
# data folder; it holds the id of the bound chronicle, its mtime is the
# last activity.
#
# Usage: hook.sh prompt|stop|open|close|touch|resume|end  (hook JSON on stdin)
# Always exits 0 and never blocks Claude Code.

# The session files (prompts) are readable by this user only.
umask 077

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

# A plain id (letters, digits, _ and -) from a field of the hook JSON before
# the tool's answer: what the tool returned never counts as its input.
field() {
  printf '%s' "$input" | tr '\n' ' ' | sed 's/"tool_response".*//' |
    sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([A-Za-z0-9_-]*\)\".*/\1/p" |
    head -n 1
}

state="${CLAUDE_PLUGIN_DATA:-$HOME/.claude/plugins/data/dalimil}/sessions"
marker="$state/$sid.live"
saved_prompt="$state/$sid.prompt.json"
# Left by SessionEnd of a session that had a binding: a resumed session
# hears that it is no longer recorded.
ended="$state/$sid.ended"
TTL_MINUTES=120

is_live() {
  [ -f "$marker" ] && [ -n "$(find "$marker" -mmin -"$TTL_MINUTES" 2>/dev/null)" ]
}

bound_chronicle() {
  cat "$marker" 2>/dev/null
}

# Sends JSON (from stdin) to the app; prints the app's answer. Fails when the
# app could not be reached or answered with an error.
send() {
  [ -n "$token" ] && [ -n "$url" ] || return 0
  # Headers go through a config on fd 3, so the token is not visible in the
  # process list.
  # --fail: an error answer is not printed as this hook's output.
  # -m: each hook's sends together stay within its timeout in hooks.json.
  curl -fsS --connect-timeout 3 -m "$1" -X POST --config /dev/fd/3 \
    --data-binary @- "$url/api/claude-code/hooks" 2>/dev/null 3<<CONFIG
header = "Authorization: Bearer $token"
header = "Content-Type: application/json"
CONFIG
}

mkdir -p "$state" 2>/dev/null || exit 0

case "$mode" in
  prompt)
    # Leftovers of sessions that ended without the SessionEnd hook. Expired
    # markers stay for a week so a returning session hears that it expired.
    find "$state" -type f -mtime +7 -delete 2>/dev/null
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
    chronicle=$(field chronicleId)
    if [ -n "$token" ] && [ -n "$url" ] && [ -n "$chronicle" ]; then
      # Reopening the bound chronicle: this turn's prompt was sent already.
      # Another chronicle gets it like a fresh binding.
      fresh=yes
      if is_live && [ "$(bound_chronicle)" = "$chronicle" ]; then fresh=no; fi
      # The binding exists only once the app accepted it.
      if printf '%s' "$input" | send 8 >/dev/null; then
        printf '%s\n' "$chronicle" > "$marker"
        if [ "$fresh" = yes ] && [ -f "$saved_prompt" ]; then
          send 8 < "$saved_prompt" >/dev/null
        fi
      fi
    fi
    ;;
  close)
    # Only a session that had a binding (live or expired) tells the app.
    if [ -f "$marker" ]; then
      rm -f "$marker"
      printf '%s' "$input" | send 8 >/dev/null
    fi
    ;;
  touch)
    if is_live; then
      # Like the app: only a call on the bound chronicle keeps it alive.
      # -c: never brings back a marker that close removed meanwhile (hooks of
      # one tool call run in parallel).
      chronicle=$(field chronicleId)
      if [ -n "$chronicle" ] && [ "$(bound_chronicle)" = "$chronicle" ]; then
        touch -c "$marker"
      fi
    elif [ -f "$marker" ]; then
      # The binding expired: tell Claude (open/close handle the binding).
      case "$(field tool_name)" in
        *__open_chronicle | *__close_chronicle) ;;
        *)
          printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"The Dalimil conversation is no longer being recorded (no Dalimil tool for 2 hours). If the user is still working on the chronicle, call open_chronicle again."}}'
          ;;
      esac
    fi
    ;;
  resume)
    # A resumed session is not recorded; one that worked on a chronicle is
    # told how to go on.
    if [ -f "$marker" ] || [ -f "$ended" ]; then
      rm -f "$marker" "$ended"
      printf '%s\n' '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"This session worked on a Dalimil chronicle, but after resuming the conversation is no longer recorded in it. If the user goes on with the chronicle, call open_chronicle again."}}'
    fi
    ;;
  end)
    # The session is over: its files go (the app's binding expires), except
    # a note for a later resume when it had a binding.
    if [ -f "$marker" ]; then : > "$ended"; fi
    rm -f "$marker" "$saved_prompt"
    ;;
esac

exit 0
