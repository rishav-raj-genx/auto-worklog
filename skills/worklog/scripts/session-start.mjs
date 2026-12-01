import fs from "node:fs";
import path from "node:path";
import { worklogRoot } from "../lib/paths.mjs";
import { loadConfig } from "../lib/config.mjs";
import { findRepoRoot, repoInfo } from "../lib/repo.mjs";
import { startText } from "../lib/index.mjs";

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    const timer = setTimeout(() => resolve(""), 1000);
    const done = (v) => {
      clearTimeout(timer);
      resolve(v);
    };
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => done(data));
    process.stdin.on("error", () => done(data));
  });
}

function logError(root, err) {
  try {
    fs.mkdirSync(root, { recursive: true });
    const msg = String(err?.message ?? err).replace(/\s+/g, " ");
    fs.appendFileSync(path.join(root, "errors.log"), `${new Date().toISOString()} ${msg}\n`);
  } catch {}
}

const root = worklogRoot();
try {
  const raw = await readStdin();
  const input = raw.trim() ? JSON.parse(raw) : {};
  const repoRoot = input.cwd ? findRepoRoot(input.cwd) : null;
  if (repoRoot) {
    const repo = repoInfo(repoRoot);
    const text = startText(root, loadConfig(root), repo);
    if (text) {
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text },
        }) + "\n",
      );
    }
  }
} catch (err) {
  logError(root, err);
}
process.exit(0);
