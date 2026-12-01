import fs from "node:fs";
import path from "node:path";

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function sweep(dir, cutoff) {
  let deleted = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      deleted += sweep(p, cutoff);
    } else {
      try {
        if (fs.statSync(p).mtimeMs < cutoff) {
          fs.unlinkSync(p);
          deleted++;
        }
      } catch {}
    }
  }
  return deleted;
}

// Deletes organised raw records (<root>/<project>/raw/.done/**) and session state
// files (<root>/.state/*) older than 30 days.
export function prune(root, now = new Date()) {
  const cutoff = now.getTime() - MAX_AGE_MS;
  let projects;
  try {
    projects = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return 0;
  }
  let deleted = 0;
  for (const p of projects) {
    if (!p.isDirectory()) continue;
    if (p.name === ".state") deleted += sweep(path.join(root, p.name), cutoff);
    else deleted += sweep(path.join(root, p.name, "raw", ".done"), cutoff);
  }
  return deleted;
}
