#!/usr/bin/env bash
# Everything that broke for users before, replayed. Run it before every npm publish (dev/CLAUDE.md, law 6).
# One after another on purpose: the machine is small and may be deploying. About 3 minutes.
set -uo pipefail
bq=$(cd "$(dirname "$0")/.." && pwd); site=$bq/../web-bunnyquery; sdk=$bq/../skapi-js; bad=0
export TMP_DIR=$(mktemp -d); trap 'rm -rf "$TMP_DIR"' EXIT
run(){ echo; echo "== $1"; shift; "$@" || { bad=1; echo "^^ FAILED"; }; }
run "engine" node "$bq/tests/engine.test.cjs"
run "widget" node "$bq/tests/widget/run.mjs"
if [ -d "$site/tests/pages" ]; then
  run "site: chat" "$site/tests/pages/serve.sh" chat 4761 "" "$bq/dist/engine.mjs"
  [ -f "$site/tests/pages/chat/keyboard.mjs" ] && RUN=keyboard run "site: the phone keyboard covers no text box" "$site/tests/pages/serve.sh" chat 4767 "" "$bq/dist/engine.mjs"
  run "site: Files page" "$site/tests/pages/serve.sh" files 4762 "" "$bq/dist/engine.mjs"
  [ -f "$site/tests/pages/files/search.mjs" ] && RUN=search run "site: Files page, search and folder details" "$site/tests/pages/serve.sh" files 4764 "" "$bq/dist/engine.mjs"
  [ -f "$site/tests/pages/files/stick.mjs" ] && RUN=stick run "site: Files page, the open folder stays in view" "$site/tests/pages/serve.sh" files 4765 "" "$bq/dist/engine.mjs"
  [ -d "$site/tests/pages/email" ] && run "site: Email page" "$site/tests/pages/serve.sh" email 4766 "" "$bq/dist/engine.mjs"
  [ -d "$site/tests/pages/news" ] && run "site: new-answer dot" "$site/tests/pages/serve.sh" news 4763 "" "$bq/dist/engine.mjs"
fi
[ -f "$sdk/tests/paging.cjs" ] && run "skapi-js: lists" node "$sdk/tests/paging.cjs"
echo; [ $bad = 0 ] && echo "ALL PASSED" || echo "SOMETHING FAILED: do not publish"
exit $bad
