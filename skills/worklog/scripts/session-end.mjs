import fs from "node:fs";
import path from "node:path";
import { worklogRoot } from "../lib/paths.mjs";
import { loadConfig } from "../lib/config.mjs";
import { parseTranscript } from "../lib/transcript.mjs";
import { reposTouched, buildRecords, writeRecords, recordDate } from "../lib/record.mjs";
import { prune } from "../lib/retention.mjs";

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(data));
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
  const input = JSON.parse(await readStdin());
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
