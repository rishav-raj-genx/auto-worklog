import fs from "node:fs";
import path from "node:path";
import os from "node:os";

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    const timer = setTimeout(() => {
      process.stdin.destroy();
      resolve("");
    }, 1000);
    timer.unref();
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

let root = process.env.CLAUDE_WORKLOG_DIR || path.join(os.homedir(), ".claude-worklog");
try {
  const { worklogRoot } = await import("../lib/paths.mjs");
  root = worklogRoot();
  const { loadConfig } = await import("../lib/config.mjs");
  const { findRepoRoot, repoInfo } = await import("../lib/repo.mjs");
  const { startText } = await import("../lib/index.mjs");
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
process.exitCode = 0;
