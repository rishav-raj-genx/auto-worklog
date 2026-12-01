import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { prune } from "../skills/worklog/lib/retention.mjs";

function put(file, ageDays, now) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{}");
  const t = new Date(now.getTime() - ageDays * 86400000);
  fs.utimesSync(file, t, t);
}

test("prune deletes old .done files and keeps everything else", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "worklog-"));
  const now = new Date();
  const oldDone = path.join(root, "p", "raw", ".done", "2026-10-01", "a.json");
  const newDone = path.join(root, "p", "raw", ".done", "2026-11-30", "b.json");
  const oldRaw = path.join(root, "p", "raw", "2026-10-01", "c.json");
  const oldLog = path.join(root, "p", "logs", "2026-10.md");
  put(oldDone, 31, now);
  put(newDone, 1, now);
  put(oldRaw, 31, now);
  put(oldLog, 31, now);
  assert.equal(prune(root, now), 1);
  assert.equal(fs.existsSync(oldDone), false);
  assert.equal(fs.existsSync(newDone), true);
  assert.equal(fs.existsSync(oldRaw), true);
  assert.equal(fs.existsSync(oldLog), true);
});

test("prune deletes session state files older than 30 days", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "worklog-"));
  const now = new Date();
  const oldState = path.join(root, ".state", "old.json");
  const newState = path.join(root, ".state", "new.json");
  put(oldState, 31, now);
  put(newState, 1, now);
  assert.equal(prune(root, now), 1);
  assert.equal(fs.existsSync(oldState), false);
  assert.equal(fs.existsSync(newState), true);
});

test("prune tolerates a missing root", () => {
  assert.equal(prune(path.join(os.tmpdir(), "worklog-does-not-exist-xyz")), 0);
});
