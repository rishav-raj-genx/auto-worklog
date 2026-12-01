import fs from "node:fs";
import path from "node:path";

// Per-session high-water mark: <root>/.state/<sessionId>.json holding {lastEnd}, the
// timestamp of the last transcript entry already recorded for that session.

const SAFE_ID = /^[\w-]+$/;

export const stateDir = (root) => path.join(root, ".state");

export function isSafeSessionId(id) {
  return typeof id === "string" && SAFE_ID.test(id);
}

function stateFile(root, sessionId) {
  if (!isSafeSessionId(sessionId)) throw new Error(`unsafe session id ${JSON.stringify(sessionId)}`);
  return path.join(stateDir(root), `${sessionId}.json`);
}

// Returns the stored lastEnd, or "" when there is none or it cannot be read.
export function readLastEnd(root, sessionId) {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(root, sessionId), "utf8"));
    return typeof s?.lastEnd === "string" && !Number.isNaN(Date.parse(s.lastEnd)) ? s.lastEnd : "";
  } catch {
    return "";
  }
}

export function writeLastEnd(root, sessionId, lastEnd) {
  const file = stateFile(root, sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ lastEnd }) + "\n");
  fs.renameSync(tmp, file);
}
