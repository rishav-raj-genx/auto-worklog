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
  const { parseTranscript } = await import("../lib/transcript.mjs");
  const { reposTouched, buildRecords, writeRecords, recordDate } = await import("../lib/record.mjs");
  const { prune } = await import("../lib/retention.mjs");
  const raw = await readStdin();
  if (!raw.trim()) throw new Error("session-end: no hook input on stdin");
  const input = JSON.parse(raw);
  const cfg = loadConfig(root);
  const parsed = await parseTranscript(input.transcript_path, {
    capturePrompts: cfg.capturePrompts !== false,
  });
  if (input.cwd) parsed.cwd = input.cwd;
  if (reposTouched(parsed).length > 0) {
    const nowIso = new Date().toISOString();
    const records = buildRecords(parsed, input.session_id, cfg, nowIso);
    writeRecords(root, records, recordDate(parsed, nowIso));
    prune(root);
  }
} catch (err) {
  logError(root, err);
}
process.exit(0);
