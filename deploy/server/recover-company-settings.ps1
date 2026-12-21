param([string]$Server='root@102.203.201.227',[switch]$PrepareOnly)
$ErrorActionPreference='Stop'
$script=@'
set -euo pipefail
health(){
  for n in {1..15}; do
    if curl -s --max-time 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:3102/login | grep -qx 200; then
      echo 'LOGIN HTTP 200'
      return 0
    fi
    sleep 2
  done
  docker ps -a --filter name=beneficiaries
  echo 'LOGIN NOT READY'
  return 1
}
if [ "$(docker inspect -f '{{.State.Running}}' beneficiaries)" = true ]; then health; exit 0; fi
test -s /opt/beneficiaries-data/data/app.db || { echo 'SOURCE DB MISSING OR EMPTY'; exit 1; }
ids=$(docker ps --no-trunc --format '{{.ID}} {{.Command}}' | awk '/scripts\/create-full-backup[.]mjs/ {print $1}')
matches=()
for id in $ids; do
  mount=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/release"}}{{.Source}}{{end}}{{end}}' "$id")
  [[ "$mount" =~ ^/opt/beneficiaries-data/backups/company-number-settings-[0-9]{8}T[0-9]{6}-[0-9]+$ ]] || continue
  args=$(docker inspect -f '{{join .Args " "}}' "$id")
  [[ "$args" = '--no-warnings scripts/create-full-backup.mjs --db /data/app.db --storage /storage --out /release/backup --application-stopped' ]] || continue
  matches+=("$id")
  target="$mount"
done
if [ "${#matches[@]}" = 1 ]; then
  file="$target/backup/app.db"
  echo "Backup: $target"
  ls -lh "$target/backup/"
  stalled(){
    [ -f "$file" ] && [ ! -s "$file" ] && [ ! -e "$target/backup/manifest.json" ] &&
      [ ! -e "$target/backup/photos.tgz" ] && [ "$(($(date +%s)-$(stat -c %Y "$file")))" -gt 120 ]
  }
  if ! stalled; then echo 'BACKUP NOT CONFIRMED STALLED'; exit 1; fi
  sleep 5
  if ! stalled; then echo 'BACKUP CHANGED'; exit 1; fi
  echo 'Stopping stalled backup container only'
  docker stop -t 8 "${matches[0]}"
  for n in {1..15}; do
    if [ "$(docker inspect -f '{{.State.Running}}' beneficiaries)" = true ]; then health; exit 0; fi
    sleep 1
  done
fi
if pgrep -af '[b]ash /tmp/company-number-settings.sh|[c]reate-full-backup.mjs' || [ "${#matches[@]}" -gt 1 ]; then
  docker ps --no-trunc --format '{{.ID}} {{.Image}} {{.Status}}' | grep beneficiaries || true
  echo 'DEPLOYMENT STILL ACTIVE'
  exit 1
fi
if [ -n "$(docker ps -q --filter ancestor=beneficiaries:latest)" ]; then echo 'OTHER APP CONTAINER ACTIVE'; exit 1; fi
docker start beneficiaries
health
# end
'@
if($PrepareOnly){return $script}
$payload="header`n"+$script.TrimEnd().Replace("`r",'')
$payload | ssh -T $Server 'tail -n +2 | bash -s'
if($LASTEXITCODE -ne 0){Write-Warning 'Check the diagnostic above.'}
