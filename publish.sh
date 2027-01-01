#!/bin/bash
# Tests the app, checks that no player names are in it, then publishes it.
set -euo pipefail
cd "$(dirname "$0")"

[ "$(git branch --show-current)" = "main" ] || { echo "Not on the main branch. Nothing published."; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Commit your changes first. Nothing published."; exit 1; }
npm test
npm run build

# Everything public: each file in the code, plus the finished app.
names="$(mktemp)"; trap 'rm -f "$names"' EXIT
ls ../rosters/*.csv >/dev/null
for f in ../rosters/*.csv; do tail -n +2 "$f" | tr -d '\r' | cut -d, -f2; done | grep . > "$names"
# Opponents' players too, from both scouting files.
python3 -I - "../scout 2027/opponent scout 2027.json" "../scout 2027/goalie scout 2027.json" >> "$names" <<'PY'
import json, sys
teams, goalies = (json.load(open(p)) for p in sys.argv[1:])
found = {p["name"].strip() for t in teams["teams"] for p in t["players"] + t["added"]} | {g["name"].strip() for g in goalies["goalies"]}
assert len(found) > 300
print("\n".join(sorted(n for n in found if " " in n)))
PY
[ -s "$names" ] || { echo "No roster names to check against. Nothing published."; exit 1; }
echo "Checking for $(wc -l < "$names" | tr -d ' ') player names"
if git grep -lFi -f "$names" || grep -rlFi -f "$names" dist; then echo "Player names found in the files above. Nothing published."; exit 1; fi

export GIT_SSH_COMMAND="ssh -i $HOME/.ssh/du-lacrosse-stats-upload -o IdentitiesOnly=yes -o UserKnownHostsFile=$HOME/.ssh/du-lacrosse-stats-github -o StrictHostKeyChecking=yes"
git push origin main

# The finished app goes on its own branch, which is what the web address shows.
touch dist/.nojekyll
export GIT_INDEX_FILE="$PWD/.git/publish-index"
rm -f "$GIT_INDEX_FILE"
git --work-tree=dist add -A -f .
tree="$(git write-tree)"
commit="$(git commit-tree "$tree" -m "Publish $(git rev-parse --short main)")"
rm -f "$GIT_INDEX_FILE"
git push --force origin "$commit:refs/heads/gh-pages"
echo "Published."
