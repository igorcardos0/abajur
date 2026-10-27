#!/usr/bin/env bash
# Experiment b (hot reload): the first Bash call of the main agent is held 20 s by the control server; 6 s into the hold
# a capture hook is added to PostToolUse in the settings file. If hooks reload without restarting the session, the
# PostToolUse of both Bash calls (after the edit) are captured with the run prefix.
# Usage: bash exp-reload.sh <variant: settings-flag|local-settings>
set -u
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here"
variant="$1"
run="exp-reload-$variant"
NODE='X:\tools\fnm\node-versions\v24.22.0\installation\node.exe'
H="$LOCALAPPDATA/Escritorio-spike"
"$NODE" ctl-server.mjs --pipe "esc-$variant" --mode pause --pause-s 20 --target main --once --quiet --log "$(cygpath -w "evidencias/$run-server-log.txt")" &
srv=$!
sleep 1.5
if [ "$variant" = "settings-flag" ]; then
  target_file="$H/run/$run.settings.json"
  sources="project"
  tpl="settings.ctl.template.json"
else
  # The hook file lives in the sandbox only during the run; renamed away at the end (never left as an active settings file).
  target_file="../sandbox/.claude/settings.local.json"
  sources="project,local"
  tpl="settings.ctl.template.json"
fi
node run-claude.mjs --run "$run" --template "$tpl" --vars "PIPE=esc-$variant,NODEOK=$NODE,MAXWAIT=590000,TIMEOUT=600" -- \
  -p --model haiku --max-turns 5 --setting-sources "$sources" --output-format json --allowedTools "Bash(echo *)" -- \
  "Run the Bash tool with: echo reload-one. Then run the Bash tool with: echo reload-two. Then reply with one short line." > /dev/null &
cl=$!
sleep 7
node -e "
const fs=require('fs');const f=process.argv[1];const n=process.argv[2].replaceAll('\\\\','/');const h=process.argv[3].replaceAll('\\\\','/');
let j={};try{j=JSON.parse(fs.readFileSync(f,'utf8'))}catch{}
j.hooks=j.hooks||{};(j.hooks.PostToolUse=j.hooks.PostToolUse||[]).push({matcher:'*',hooks:[{type:'command',command:n,args:[h+'/capture.mjs'],timeout:10}]});
fs.writeFileSync(f,JSON.stringify(j,null,2));console.log('edited',new Date().toISOString());
" "$target_file" "$NODE" "$here" > "evidencias/$run-edit.txt"
wait "$cl"
kill "$srv" 2>/dev/null
[ "$variant" = "local-settings" ] && mv "$target_file" "evidencias/$run-settings.local.json.txt"
echo "PostToolUse captures for $run: $(ls ../payloads/hooks/raw | grep -c "^$run-.*PostToolUse.*stdin")" >> "evidencias/$run-edit.txt"
cat "evidencias/$run-edit.txt"
