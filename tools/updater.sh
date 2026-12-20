#!/bin/sh
# Lets the "Update now" button in Print Bench update the server it runs on.
#
#   sh tools/updater.sh install     once, in this folder on the server, as the user who runs "git pull" and docker there
#   sh tools/updater.sh remove      to stop it again
#
# Installing adds one line to your crontab, so this runs every minute. The app itself gets no rights over the server or
# Docker: it can only leave a note that says "update" or "look", and everything done about it is written below.
# An update gets the newest version of the branch that is checked out here, builds it while the old one keeps running, keeps a
# copy of the data, and swaps. If the new version doesn't answer within two minutes, the old version and the data come back.

SERVICE=print-bench; IMAGE=print-bench; OLD=print-bench-old
PATH="$PATH:/usr/local/bin:/usr/bin:/bin:/snap/bin"; export PATH
GIT_TERMINAL_PROMPT=0; export GIT_TERMINAL_PROMPT # never wait for a password nobody can type
WAIT="${UPDATER_WAIT:-5}"

inside() { docker compose exec -T "$SERVICE" sh -c "$1" 2>/dev/null; }
aside() { docker compose run --rm --no-deps -T --entrypoint sh "$SERVICE" -c "$1" </dev/null >/dev/null 2>&1; } # with the app stopped
version() { sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' | head -n 1; }
oneline() { tr '\r\n' '  ' | cut -c 1-300; }

# The state the app shows. Written next to the old one and then moved, so the app never reads half of it.
tell() { # state, text
  {
    echo "seen=$(date +%s)"; echo "state=$1"; echo "said=$(printf %s "$2" | oneline)"; echo "from=$FROM"; echo "to=$TO"
    echo "branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)"; echo "behind=$BEHIND"; echo "next=$NEXT"; echo "ended=$ENDED"; echo "trouble=$TROUBLE"
    [ "${BEHIND:-0}" -gt 0 ] 2>/dev/null && git log --format='news=%s' 'HEAD..@{u}' 2>/dev/null | head -n 12
  } | docker compose exec -T "$SERVICE" sh -c 'mkdir -p /data/update && cat > /data/update/status.new && mv /data/update/status.new /data/update/status' 2>/dev/null
}
look() {
  BEHIND=$(git rev-list --count 'HEAD..@{u}' 2>/dev/null || echo 0); NEXT=$(git show '@{u}:package.json' 2>/dev/null | version)
}
# The result of the last update, kept on this side because the app is gone for a moment during one.
remember() { printf '%s\n%s\n%s\n%s\n%s\n' "$1" "$2" "$FROM" "$TO" "$(date +%s)" > "$KEPT"; }
recall() { [ -f "$KEPT" ] || return 1; STATE=$(sed -n 1p "$KEPT"); SAID=$(sed -n 2p "$KEPT"); FROM=$(sed -n 3p "$KEPT"); TO=$(sed -n 4p "$KEPT"); ENDED=$(sed -n 5p "$KEPT"); }
finish() { remember "$1" "$2"; recall; look; tell "$STATE" "$SAID"; }

# Asked inside the container. No dollar signs or backticks in it: the shell there would read them as its own.
ASK='node -e "fetch(\"http://127.0.0.1:\" + (process.env.PORT || 8484) + \"/api/me\").then(r => r.ok ? console.log(require(\"/app/package.json\").version) : console.error(r.status))"'
# Answers, with the version that was just built, twice in a row: one that starts and falls over doesn't count.
answers() { # version
  n=0; good=0
  while [ "$n" -lt "${UPDATER_TRIES:-24}" ]; do
    n=$((n + 1)); sleep "$WAIT"
    got=$(inside "$ASK" | tr -d '\r\n ')
    if [ -n "$got" ] && { [ -z "$1" ] || [ "$got" = "$1" ]; }; then good=$((good + 1)); else good=0; fi
    [ "$good" -ge 2 ] && return 0
  done
  { echo 'The last question to the app, and what came back:'; docker compose exec -T "$SERVICE" sh -c "$ASK"; } >>"$LOG" 2>&1
  return 1
}

update() {
  ENDED=; WAS=$(git rev-parse HEAD); FROM=$(version < package.json); TO=$NEXT
  tell working 'Getting the new version'
  if ! out=$(git fetch --quiet 2>&1); then finish failed "The server could not reach GitHub, so nothing changed. $(printf %s "$out" | oneline)"; return; fi
  look; TO=$NEXT
  if [ "${BEHIND:-0}" -eq 0 ]; then finish same 'This is the newest version.'; return; fi
  PAST=$(docker image inspect -f '{{.Id}}' "$OLD" 2>/dev/null)
  docker image tag "$IMAGE" "$OLD" >/dev/null 2>&1 || { finish failed 'The version that is running could not be kept for going back, so nothing changed.'; return; }
  if ! out=$(git merge --ff-only --quiet '@{u}' 2>&1); then finish failed "Files were changed by hand in this folder on the server, so nothing was updated. $(printf %s "$out" | oneline)"; return; fi
  tell working 'Building it. Print Bench keeps running meanwhile'
  if ! docker compose build "$SERVICE" >"$LOG" 2>&1; then
    git reset --quiet --keep "$WAS"; docker image tag "$OLD" "$IMAGE" >/dev/null 2>&1
    finish failed 'The new version could not be built, so nothing changed. The server may have been offline, or is out of space.'; return
  fi
  tell working 'Restarting with the new version'
  docker compose stop "$SERVICE" >>"$LOG" 2>&1
  # With the app stopped, so the copy is whole.
  if ! aside 'rm -rf /data/update/before && mkdir -p /data/update/before && cp /data/printbench.db* /data/update/before/'; then
    git reset --quiet --keep "$WAS"; docker image tag "$OLD" "$IMAGE" >/dev/null 2>&1; docker compose up -d --no-deps --no-build "$SERVICE" >>"$LOG" 2>&1
    answers ''; finish failed 'The data could not be copied first, so the old version was started again. Is the disk full?'; return
  fi
  docker compose up -d --no-deps --no-build "$SERVICE" >>"$LOG" 2>&1
  if answers "$TO"; then
    finish done "Updated from $FROM to $TO."
    # The optional slicer is rebuilt afterwards, if it is used here. It may take long or fail: the app doesn't need it.
    if docker inspect print-bench-slicer >/dev/null 2>&1; then docker compose --profile slicer up -d --build slicer >>"$LOG" 2>&1; fi
    [ -n "$PAST" ] && [ "$PAST" != "$(docker image inspect -f '{{.Id}}' "$OLD" 2>/dev/null)" ] && docker image rm "$PAST" >/dev/null 2>&1 # the version before the one kept
    return
  fi
  docker compose logs --tail 40 "$SERVICE" >>"$LOG" 2>&1
  docker compose stop "$SERVICE" >>"$LOG" 2>&1
  git reset --quiet --keep "$WAS"; docker image tag "$OLD" "$IMAGE" >/dev/null 2>&1
  aside 'ls /data/update/before/printbench.db && rm -f /data/printbench.db /data/printbench.db-wal /data/printbench.db-shm && cp /data/update/before/printbench.db* /data/'
  docker compose up -d --no-deps --no-build "$SERVICE" >>"$LOG" 2>&1
  if answers "$FROM"; then finish back "Version $TO did not start, so $FROM and its data are back. What happened is in $LOG on the server."
  else finish failed "Version $TO did not start, and $FROM does not answer either. Look at $LOG on the server."; fi
}

every_minute() {
  # One at a time. A lock left behind by a power cut counts for an hour.
  find "$LOCK" -maxdepth 0 -mmin +60 -exec rmdir {} \; 2>/dev/null
  mkdir "$LOCK" 2>/dev/null || return 0
  trap 'rmdir "$LOCK" 2>/dev/null' EXIT INT TERM
  ask=$(inside 'for w in update look; do if [ -f /data/update/$w ]; then rm -f /data/update/update /data/update/look; echo $w; break; fi; done' | tr -d '\r\n ')
  STATE=idle; SAID=; FROM=; TO=; ENDED=; TROUBLE=; recall
  # Updated by hand since: the last result is about another version.
  left=$FROM; [ "$STATE" = done ] && left=$TO
  if [ -n "$left" ] && [ "$left" != "$(version < package.json)" ]; then rm -f "$KEPT"; STATE=idle; SAID=; FROM=; TO=; ENDED=; fi
  look
  if [ "$ask" = update ]; then update; return; fi
  if [ "$ask" = look ] || [ ! -f "$GITDIR/print-bench-looked" ] || [ -n "$(find "$GITDIR/print-bench-looked" -mmin +60 2>/dev/null)" ]; then
    if out=$(git fetch --quiet 2>&1); then : > "$GITDIR/print-bench-trouble"; else printf %s "$out" | oneline > "$GITDIR/print-bench-trouble"; fi
    : > "$GITDIR/print-bench-looked"; look
  fi
  TROUBLE=$(cat "$GITDIR/print-bench-trouble" 2>/dev/null)
  tell "$STATE" "$SAID"
}

install() {
  command -v git >/dev/null || { echo 'git is not installed here.'; exit 1; }
  git rev-parse --verify --quiet '@{u}' >/dev/null || { echo "This folder doesn't follow a branch on GitHub. Run it in the folder where you run \"git pull\"."; exit 1; }
  docker compose ps >/dev/null 2>&1 || { echo 'This user may not use Docker here. Run it as the user who runs "docker compose" for Print Bench.'; exit 1; }
  [ -n "$(inside 'echo yes')" ] || { echo 'Print Bench is not running. Start it first:  docker compose up -d --build'; exit 1; }
  GIT_TERMINAL_PROMPT=0 git fetch --quiet || { echo 'Git asks for a password here. Set up a key or a saved token first, so that "git pull" works without typing one.'; exit 1; }
  command -v crontab >/dev/null || { echo "There is no cron here. Let something else run this every minute:  sh $HERE/tools/updater.sh"; exit 1; }
  { crontab -l 2>/dev/null | grep -v 'tools/updater.sh'; echo "* * * * * sh '$HERE/tools/updater.sh' >/dev/null 2>&1"; } | crontab - || exit 1
  echo 'Done. Within a minute, the Update card under Settings shows what is new.'
}

main() {
  HERE=$(cd "$(dirname "$0")/.." && pwd) || exit 1
  cd "$HERE" || exit 1
  GITDIR=$(git rev-parse --absolute-git-dir) || exit 1
  LOCK="$GITDIR/print-bench-lock"; KEPT="$GITDIR/print-bench-last"; LOG="$GITDIR/print-bench-update.log"
  case "$1" in
    install) install ;;
    remove) crontab -l 2>/dev/null | grep -v 'tools/updater.sh' | crontab -; echo 'Removed. Update with "git pull" and "docker compose up -d --build" from now on.' ;;
    '') every_minute; exit 0 ;;
    *) echo 'Use: sh tools/updater.sh install, or remove'; exit 1 ;;
  esac
}
# On the last line, and leaving right after: an update replaces this file while it runs.
main "$@"; exit
