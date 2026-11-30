#!/bin/bash
# Runs the "Verification Protocol" commands of MoT prompts 49–70, each at its own green tag
# (60 and 62 have no tag on this branch and run at inc-70-green). The commit/tag lines are
# skipped. Every command is shown, its output printed, and a PASS/FAIL line written.
# Logs: docs/verification-49-70/log-NN.txt; overview: docs/verification-49-70/summary.txt.
cd "$(dirname "$0")/../.." || exit 1
source ~/.nvm/nvm.sh >/dev/null
OUT=docs/verification-49-70
VN="node $(ls -d node_modules/.pnpm/vite-node@3.2.4*/node_modules/vite-node | head -1)/vite-node.mjs"
BRANCH=$(git rev-parse --abbrev-ref HEAD)
: > $OUT/summary.txt

for n in 49 50 51 52 53 54 55 56 57 58 59 60 61 62 63 64 65 66 67 68 69 70; do
  file=$(ls prompts/$n-*.md)
  ref=inc-$n-green
  git rev-parse -q --verify $ref >/dev/null || ref=inc-70-green
  git checkout -q -- . && git checkout -q --detach $ref
  log=$OUT/log-$n.txt
  printf '\n\033[1;36m===== Prompt %s (%s) at %s %s =====\033[0m\n' "$n" "$file" "$ref" "$(git rev-parse --short HEAD)" | tee $log
  fails=0
  while IFS= read -r line; do
    [[ -z "$line" || "$line" == git\ commit* ]] && continue
    cmd=$(sed "s#pnpm exec vite-node#$VN#" <<<"$line")
    printf '\033[1m$ %s\033[0m\n' "$line" | tee -a $log
    output=$(bash -o pipefail -c "${cmd%%#*}" 2>&1); rc=$?
    printf '%s\n' "$output" | tail -n 25 | tee -a $log
    if [[ "$line" == grep* ]]; then
      # A grep check expects nothing found (or a count of 0).
      [[ -z "$(tr -d '[:space:]' <<<"$output")" || "$(tr -d '[:space:]' <<<"$output")" == 0 ]] && rc=0 || rc=1
    fi
    if [[ $rc -eq 0 ]]; then printf '\033[32mPASS\033[0m\n' | tee -a $log; else printf '\033[31mFAIL (exit %s)\033[0m\n' $rc | tee -a $log; fails=$((fails+1)); fi
  done < <(awk '/### 3\. Verification/{s=1} s&&/^```bash/{b=1;next} b&&/^```/{exit} b{print}' "$file")
  echo "Prompt $n at $ref: $([[ $fails -eq 0 ]] && echo PASS || echo "FAIL ($fails)")" | tee -a $OUT/summary.txt
done

git checkout -q -- . && git checkout -q "$BRANCH"
printf '\n\033[1m===== Summary =====\033[0m\n'; cat $OUT/summary.txt
