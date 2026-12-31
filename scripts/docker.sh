#!/usr/bin/env bash
# Backs up and updates Side Pot when it runs in Docker.
#
#   sudo bash scripts/docker.sh backup
#   sudo bash scripts/docker.sh update path/to/setup-beside-vanta.sh [its arguments]
#   sudo bash scripts/docker.sh restore path/to/backup.db
#   sudo bash scripts/docker.sh key groq       asks for the bots' chat key and restarts (or: key gemini)
#
# The container is found by looking for "side" and "pot" in its name or image. If that
# picks nothing or too much, name it: CONTAINER=my-name sudo -E bash scripts/docker.sh backup
# Backups go to ~/side-pot-backups, or to the folder in BACKUPS.

set -euo pipefail
fail() { printf '\n%s\n' "$*" >&2; exit 1; }
JOB="${1:-}"; shift || true
command -v docker >/dev/null || fail "Docker is not installed here."
docker info >/dev/null 2>&1 || fail "Docker does not answer. Run this with sudo."

find_it() {
  if [ -n "${CONTAINER:-}" ]; then echo "$CONTAINER"; return; fi
  local all; all="$(docker ps --format '{{.Names}} {{.Image}}' | grep -Ei 'side[-_ ]?pot' | awk '{print $1}' || true)"
  [ "$(printf '%s' "$all" | grep -c .)" = 1 ] || fail "Could not tell which container is Side Pot. Running now:
$(docker ps --format '  {{.Names}}  ({{.Image}})')
Name it like this: CONTAINER=the-name sudo -E bash scripts/docker.sh ${JOB:-backup}"
  echo "$all"
}
run_js() { docker exec -i "$1" node --disable-warning=ExperimentalWarning --input-type=commonjs -; }
db_path() { echo 'const p=require("path");console.log(p.resolve(process.env.DB_FILE||"data/poker.db"))' | run_js "$1"; }
COUNT='const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.env.DB_FILE||"data/poker.db",{readOnly:true});const n=(q)=>d.prepare(q).get().n;
const bots=d.prepare("PRAGMA table_info(users)").all().some((c)=>c.name==="is_bot")?"NOT is_bot":"1";
console.log(n("SELECT COUNT(*) n FROM users WHERE "+bots),n("SELECT COUNT(*) n FROM hands"),n("SELECT COALESCE(SUM(wallet),0) n FROM users WHERE "+bots)+n("SELECT COALESCE(SUM(chips),0) n FROM table_chips WHERE user_id IN (SELECT id FROM users WHERE "+bots+")"));'
count() { printf '%s' "$COUNT" | run_js "$1"; }

# The accounts have to live outside the container, or a new container starts empty.
check_kept() {
  local dir; dir="$(dirname "$2")"
  while read -r mount; do
    [ -n "$mount" ] || continue
    case "$dir/" in "$mount"/*) return 0;; esac
  done < <(docker inspect -f '{{range .Mounts}}{{println .Destination}}{{end}}' "$1")
  fail "Stopped before changing anything. The database is at $2 inside the container and that folder is not kept in a volume, so a new container would start with no accounts. Your backup is safe at ${3:-$BACKUPS}."
}

BACKUPS="${BACKUPS:-$(eval echo "~${SUDO_USER:-$USER}")/side-pot-backups}"
backup() {
  mkdir -p "$BACKUPS"; chmod 700 "$BACKUPS"
  FILE="$BACKUPS/poker-$(date +%Y-%m-%d-%H%M%S).db"
  # VACUUM INTO makes a complete copy while people are playing. Copying the file by hand can miss the newest changes.
  echo 'const fs=require("fs"),{DatabaseSync}=require("node:sqlite");const o="/tmp/side-pot-backup.db";fs.rmSync(o,{force:true});
    const d=new DatabaseSync(process.env.DB_FILE||"data/poker.db");d.exec("PRAGMA busy_timeout=10000");d.exec("VACUUM INTO \x27"+o+"\x27");d.close();
    const c=new DatabaseSync(o,{readOnly:true}).prepare("PRAGMA integrity_check").get();if(Object.values(c)[0]!=="ok")throw new Error("the copy is damaged");' | run_js "$1"
  # Read through the container, so that this also works when its /tmp is kept in memory.
  docker exec "$1" node -e 'process.stdout.write(require("fs").readFileSync("/tmp/side-pot-backup.db"))' > "$FILE"
  docker exec "$1" node -e 'require("fs").rmSync("/tmp/side-pot-backup.db")'
  [ "$(head -c 15 "$FILE")" = "SQLite format 3" ] || fail "The backup did not come out right. Nothing was changed."
  chmod 600 "$FILE"; [ -z "${SUDO_USER:-}" ] || chown -R "$SUDO_USER" "$BACKUPS"
  echo "Backup: $FILE ($(du -h "$FILE" | cut -f1))"
}
wait_ready() {
  for _ in $(seq 60); do
    docker exec "$1" node -e 'fetch("http://127.0.0.1:"+(process.env.PORT||3000)+"/health").then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' 2>/dev/null && return 0
    sleep 1
  done
  return 1
}

case "$JOB" in
  backup) backup "$(find_it)";;
  update)
    SCRIPT="${1:-}"; [ -f "$SCRIPT" ] || fail "Say where your script is: sudo bash scripts/docker.sh update ./setup-beside-vanta.sh"
    shift
    NAME="$(find_it)"; DB="$(db_path "$NAME")"
    backup "$NAME"; check_kept "$NAME" "$DB" "$FILE"
    read -r users hands chips <<<"$(count "$NAME")"
    echo "Before: $users players, $hands hands, $chips chips"
    (cd "$(dirname "$SCRIPT")" && bash "./$(basename "$SCRIPT")" "$@")
    NAME="$(find_it)"
    wait_ready "$NAME" || { docker logs --tail 30 "$NAME" || true; fail "The new version does not answer. The lines above say why. Your backup is $FILE"; }
    read -r users2 hands2 chips2 <<<"$(count "$NAME")"
    echo "After:  $users2 players, $hands2 hands, $chips2 chips"
    [ "$users2" -ge "$users" ] && [ "$hands2" -ge "$hands" ] || fail "Some accounts or hands are missing. Your backup is $FILE. Put it back with: sudo bash scripts/docker.sh restore $FILE"
    echo "Done. Chips can differ a little if a hand was being played.";;
  restore)
    COPY="${1:-}"; [ -f "$COPY" ] || fail "Say which backup: sudo bash scripts/docker.sh restore ~/side-pot-backups/poker-....db"
    [ "$(head -c 15 "$COPY")" = "SQLite format 3" ] || fail "$COPY is not a Side Pot backup."
    NAME="$(find_it)"; DB="$(db_path "$NAME")"
    backup "$NAME"; echo "That is a copy of how things are now, in case you change your mind."
    # The copy goes in beside the database first and is swapped in while nobody is writing.
    docker exec -i "$NAME" node -e 'const fs=require("fs");const d=process.argv[1];fs.writeFileSync(d+".new",fs.readFileSync(0))' "$DB" < "$COPY"
    docker exec "$NAME" node -e 'const fs=require("fs");const d=process.argv[1];for(const x of ["-wal","-shm"])fs.rmSync(d+x,{force:true});fs.renameSync(d+".new",d)' "$DB"
    docker restart -t 0 "$NAME" >/dev/null
    wait_ready "$NAME" || fail "The server does not answer after the restore."
    read -r users hands chips <<<"$(count "$NAME")"
    echo "Restored: $users players, $hands hands, $chips chips";;
  key)
    case "${1:-}" in groq) VAR=GROQ_API_KEY;; gemini) VAR=GEMINI_API_KEY;; *) fail "Say which one: key groq, or key gemini";; esac
    NAME="$(find_it)"; DB="$(db_path "$NAME")"
    read -rsp "Paste the key (it stays hidden), then press Enter. Empty turns it off: " KEY; echo
    [[ "$KEY" =~ ^[A-Za-z0-9._-]*$ ]] || fail "That does not look like a key."
    # Kept next to the database, so it survives updates. Only the server's own user can read it.
    printf '%s' "$KEY" | docker exec -i "$NAME" node -e 'const fs=require("fs"),p=require("path");const[,v,d]=process.argv;const f=p.join(p.dirname(d),"side-pot.env"),k=fs.readFileSync(0,"utf8");
      let t="";try{t=fs.readFileSync(f,"utf8")}catch{}t=t.split("\n").filter(l=>l&&!l.startsWith(v+"=")).concat(k?[v+"="+k]:[]).join("\n")+"\n";fs.writeFileSync(f,t,{mode:0o600});fs.chmodSync(f,0o600)' "$VAR" "$DB"
    docker restart -t 5 "$NAME" >/dev/null; wait_ready "$NAME" || fail "The server does not answer after the restart."
    echo "Saved and restarted.";;
  *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//';;
esac
