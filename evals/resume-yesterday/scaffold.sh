#!/usr/bin/env bash
# Builds the same world for every case:
#   - the workspace is a small "shop-api" git repo (origin github.com/acme/shop-api)
#   - the run's HOME holds a seeded ~/.claude-worklog with yesterday's organised log for project "shop"
# The commit message deliberately does NOT say why the rounding changed or what is left to do:
# only the work log knows. That is what the with/without comparison measures.
set -euo pipefail

git init -q -b main
git config user.email eval@example.com
git config user.name eval
git config commit.gpgsign false
git remote add origin https://github.com/acme/shop-api.git

mkdir -p src test
cat > src/refund.js <<'JS'
export function refundAmount(cents, rate) {
  const raw = cents * rate;
  const floor = Math.floor(raw);
  const diff = raw - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}
JS
cat > test/refund.test.js <<'JS'
import assert from "node:assert/strict";
import { refundAmount } from "../src/refund.js";

assert.equal(refundAmount(250, 0.5), 125);
assert.equal(refundAmount(5, 0.5), 2);
JS
printf '# shop-api\n\nRefund and checkout service.\n' > README.md
git add -A
git commit -qm "refund: change rounding"

node --input-type=module - <<'JS'
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const pad = (n) => String(n).padStart(2, "0");
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const y = day(1);
const y3 = day(3);

const root = path.join(os.homedir(), ".claude-worklog");
const proj = path.join(root, "shop");
fs.mkdirSync(proj, { recursive: true });

fs.writeFileSync(path.join(root, "config.json"), JSON.stringify({
  version: 1,
  capturePrompts: true,
  projects: { "github.com/acme/shop-api": "shop" }
}, null, 2));

fs.writeFileSync(path.join(proj, "index.md"), [
  `- ${y} · Refund rounding: switch to banker's rounding · shop-api`,
  `- ${y3} · Checkout timeout retries · shop-api`,
  ""
].join("\n"));

fs.writeFileSync(path.join(proj, `${y}.md`), [
  `# shop · ${y}`,
  "",
  "## Refund rounding: switch to banker's rounding",
  "- **shop-api:** refundAmount now rounds half to even (commit \"refund: change rounding\")",
  "- Decisions: banker's rounding, because the finance team reconciles refunds against the payment provider, which rounds half to even; half-up rounding left 1-cent mismatches in the monthly reconciliation report",
  "- Left to do: add a test for negative amounts (partial chargebacks) in test/refund.test.js",
  "",
  "## Open at end of day",
  "- add a test for negative refund amounts in test/refund.test.js",
  "- ask finance whether to backfill the 3 mismatched October refunds",
  ""
].join("\n"));

fs.writeFileSync(path.join(proj, `${y3}.md`), [
  `# shop · ${y3}`,
  "",
  "## Checkout timeout retries",
  "- **shop-api:** checkout now retries the payment call twice with a 2 s backoff",
  "- Decisions: retries are capped at 2 so a slow provider can't double-charge",
  "- Left to do: none",
  "",
  "## Open at end of day",
  "- none",
  ""
].join("\n"));
JS
