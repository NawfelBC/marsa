#!/bin/sh
# Every audit capture into one folder (ui-audit/before or ui-audit/after). Needs the audit server on :3300.
# Screens are shot with reduced motion so entrance animations never show mid-frame.
set -e
OUT=${1:-ui-audit/before}
ONLY=${2:-}
CHECK=51eab89b-359d-4515-b80c-b6a76fdb787d
run() { pnpm exec tsx ui-audit/scripts/capture.ts "$OUT" "$@" ${ONLY:+--only "$ONLY"}; }
run
run --widths 1440,390 --light
run --as khalid@kanzaracargo.ae --prefix owner__ --no-empty \
  --routes /app/customers/new,/app/settings/team,/app/checks/$CHECK,/app/checks/$CHECK/xray,/app,/app/settings,/app/shipments/KCS-10342
pnpm exec tsx ui-audit/scripts/states.ts "$OUT"
rm -f "$OUT"/app_customers_new--*.png "$OUT"/app_settings_team--*.png
python3 ui-audit/scripts/analyse.py "$OUT" > "$OUT/analysis.txt"
