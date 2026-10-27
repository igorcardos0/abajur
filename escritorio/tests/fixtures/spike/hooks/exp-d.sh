#!/usr/bin/env bash
# Experiment d (pause): one sandbox session per case, each with its own pipe/server; the first PreToolUse of the main
# agent is held by the server (--once). Usage: bash exp-d.sh <case> <pause_s> <hook_timeout_s> <client_max_wait_ms>
set -u
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here"
case_id="$1"; pause_s="$2"; timeout_s="$3"; maxwait="$4"
NODE='X:\tools\fnm\node-versions\v24.22.0\installation\node.exe'
log="$(cygpath -w "evidencias/exp-$case_id-server-log.txt")"
"$NODE" ctl-server.mjs --pipe "esc-$case_id" --mode pause --pause-s "$pause_s" --target main --once --quiet --log "$log" &
srv=$!
sleep 1.5
node run-claude.mjs --run "exp-$case_id" --template settings.ctl.template.json \
  --vars "PIPE=esc-$case_id,NODEOK=$NODE,MAXWAIT=$maxwait,TIMEOUT=$timeout_s" -- \
  -p --model haiku --max-turns 4 --setting-sources project --output-format json --allowedTools "Bash(echo *)" -- \
  "Run the Bash tool once with: echo pause-$case_id. Then reply with one short line." > /dev/null
sleep 2
# Any client process left behind for this pipe?
powershell -NoProfile -Command "\$p = Get-CimInstance Win32_Process -Filter \"Name='escritorio-hook-ctl.exe'\" | Where-Object { \$_.CommandLine -like '*esc-$case_id *' }; 'leftover_clients=' + @(\$p).Count" > "evidencias/exp-$case_id-leftover.txt"
kill "$srv" 2>/dev/null
echo "done $case_id"
