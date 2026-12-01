import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { localDate } from "../skills/worklog/lib/paths.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, "..", "skills", "worklog", "scripts", "session-end.mjs");
const fixture = fs.readFileSync(path.join(here, "fixtures", "transcript.jsonl"), "utf8");

function tmp() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "worklog-")));
}
function makeRepo() {
  const repo = tmp();
  execFileSync("git", ["init", "-q"], { cwd: repo, stdio: "ignore" });
  return repo;
}
function writeTranscript(dir, cwd) {
  const file = path.join(dir, "t.jsonl");
  const fwd = (p) => p.split(String.fromCharCode(92)).join("/");
  const text = fixture.split("/work/demo").join(fwd(cwd));
  // JSON-escape-safe: forward slashes only, so no backslashes enter the JSONL.
  fs.writeFileSync(file, text);
  return file;
}
function run(input, root) {
  return spawnSync("node", [script], {
    input: JSON.stringify(input),
    env: { ...process.env, CLAUDE_WORKLOG_DIR: root },
    encoding: "utf8",
  });
}
function listJson(root) {
  const out = [];
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && e.name === ".state") continue;
      if (e.isDirectory()) walk(p);
      else if (p.endsWith(".json") && e.name !== "config.json") out.push(p);
    }
  };
  walk(root);
  return out;
}

test("session-end writes a raw record for a repo session", () => {
  const repo = makeRepo();
  const root = tmp();
  const transcript = writeTranscript(tmp(), repo);
  const r = run({ session_id: "sess-1", transcript_path: transcript, cwd: repo }, root);
  assert.equal(r.status, 0, r.stderr);
  const files = listJson(root);
  assert.equal(files.length, 1);
  assert.equal(path.basename(files[0]), "sess-1.json");
  assert.match(files[0].split(path.sep).join("/"), /\/raw\/2026-12-01\/sess-1\.json$/);
  const rec = JSON.parse(fs.readFileSync(files[0], "utf8"));
  assert.equal(rec.sessionId, "sess-1");
  assert.equal(rec.v, 1);
  assert.ok(rec.repos[0].files.includes("src/login.js"));
  assert.ok(rec.repos[0].milestones.some((m) => m.kind === "pr-create"));
});

test("session-end writes nothing when cwd is outside any repo", () => {
  const outside = tmp();
  const root = tmp();
  const transcript = writeTranscript(tmp(), outside);
  const r = run({ session_id: "s", transcript_path: transcript, cwd: outside }, root);
  assert.equal(r.status, 0);
  assert.deepEqual(listJson(root), []);
});

test("session-end logs a missing transcript and exits 0", () => {
  const repo = makeRepo();
  const root = tmp();
  const r = run(
    { session_id: "s", transcript_path: path.join(root, "nope.jsonl"), cwd: repo },
    root,
  );
  assert.equal(r.status, 0);
  const log = fs.readFileSync(path.join(root, "errors.log"), "utf8");
  assert.match(log, /^\d{4}-\d{2}-\d{2}T\S+ .*ENOENT/);
});

test("session-end survives garbage stdin", () => {
  const root = tmp();
  const r = spawnSync("node", [script], {
    input: "not json",
    env: { ...process.env, CLAUDE_WORKLOG_DIR: root },
    encoding: "utf8",
  });
  assert.equal(r.status, 0);
  assert.ok(fs.existsSync(path.join(root, "errors.log")));
});

test("session-end exits 0 within about 2 s when stdin is never closed", async () => {
  const root = tmp();
  const t0 = Date.now();
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, CLAUDE_WORKLOG_DIR: root },
    stdio: ["pipe", "ignore", "ignore"],
  });
  // Never write to or end stdin.
  const code = await new Promise((resolve) => {
    const kill = setTimeout(() => {
      child.kill();
      resolve("timeout");
    }, 5000);
    child.on("exit", (c) => {
      clearTimeout(kill);
      resolve(c);
    });
  });
  const ms = Date.now() - t0;
  assert.equal(code, 0);
  assert.ok(ms < 2500, `took ${ms} ms`);
});

test("session-end imports only node builtins statically", () => {
  const src = fs.readFileSync(script, "utf8");
  const statics = [...src.matchAll(/^import\s.*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(statics.length > 0);
  for (const s of statics) assert.match(s, /^node:/, s);
});

test("session-end records a session outside any repo that cd's into one", () => {
  const outside = tmp();
  const repo = makeRepo();
  const root = tmp();
  const fwd = (p) => p.split(String.fromCharCode(92)).join("/");
  const lines = [
    { type: "user", origin: { kind: "human" }, message: { content: "push it" }, timestamp: "2026-12-01T09:00:00.000Z", cwd: fwd(outside) },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: `cd "${fwd(repo)}" && git push` } }] }, timestamp: "2026-12-01T09:05:00.000Z" },
  ];
  const transcript = path.join(tmp(), "t.jsonl");
  fs.writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const r = run({ session_id: "cd-1", transcript_path: transcript, cwd: outside }, root);
  assert.equal(r.status, 0, r.stderr);
  const files = listJson(root);
  assert.equal(files.length, 1);
  const rec = JSON.parse(fs.readFileSync(files[0], "utf8"));
  assert.equal(rec.repos.length, 1);
  assert.deepEqual(rec.repos[0].files, []);
  assert.ok(rec.repos[0].milestones.some((m) => m.kind === "push" && m.text === "git push"));
});

// --- resumed sessions: per-session high-water mark in <root>/.state/<sessionId>.json ---

function appendLines(file, lines) {
  fs.appendFileSync(file, "\n" + lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}

test("session-end: the same transcript processed twice gives one record", () => {
  const repo = makeRepo();
  const root = tmp();
  const transcript = writeTranscript(tmp(), repo);
  const input = { session_id: "resume-1", transcript_path: transcript, cwd: repo };
  assert.equal(run(input, root).status, 0);
  assert.equal(run(input, root).status, 0);
  assert.equal(listJson(root).length, 1);
  assert.ok(!fs.existsSync(path.join(root, "errors.log")), "no hook errors");
  const state = JSON.parse(fs.readFileSync(path.join(root, ".state", "resume-1.json"), "utf8"));
  assert.deepEqual(state, { lastEnd: "2026-12-01T09:20:00.000Z" });
});

test("session-end: a resumed session records only the new prompts and files, dated by the new entries", () => {
  const repo = makeRepo();
  const root = tmp();
  const transcript = writeTranscript(tmp(), repo);
  const input = { session_id: "resume-2", transcript_path: transcript, cwd: repo };
  assert.equal(run(input, root).status, 0);
  const first = listJson(root);
  assert.equal(first.length, 1);

  const fwd = (p) => p.split(String.fromCharCode(92)).join("/");
  const later = "2026-12-03T02:00:00.000Z";
  appendLines(transcript, [
    { type: "user", origin: { kind: "human" }, message: { content: "pick up where we left off" }, timestamp: later, cwd: fwd(repo) },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: `${fwd(repo)}/src/resume.js` } }] }, timestamp: "2026-12-03T02:05:00.000Z" },
  ]);
  assert.equal(run(input, root).status, 0);
  assert.ok(!fs.existsSync(path.join(root, "errors.log")), "no hook errors");

  const files = listJson(root);
  assert.equal(files.length, 2);
  assert.ok(fs.existsSync(first[0]), "the first record is kept");
  const second = files.find((f) => f !== first[0]);
  const rec = JSON.parse(fs.readFileSync(second, "utf8"));
  assert.equal(rec.sessionId, "resume-2");
  assert.deepEqual(rec.prompts, ["pick up where we left off"]);
  assert.deepEqual(rec.repos[0].files, ["src/resume.js"]);
  assert.deepEqual(rec.repos[0].milestones, []);
  assert.equal(rec.start, later);
  assert.equal(rec.end, "2026-12-03T02:05:00.000Z");
  const day = localDate(new Date("2026-12-03T02:05:00.000Z"));
  assert.equal(path.basename(path.dirname(second)), day);

  const firstRec = JSON.parse(fs.readFileSync(first[0], "utf8"));
  assert.ok(!firstRec.repos[0].files.includes("src/resume.js"), "the first record is unchanged");
  const state = JSON.parse(fs.readFileSync(path.join(root, ".state", "resume-2.json"), "utf8"));
  assert.deepEqual(state, { lastEnd: "2026-12-03T02:05:00.000Z" });
});

test("session-end: a resumed session with nothing new writes no record but advances the mark", () => {
  const repo = makeRepo();
  const root = tmp();
  const transcript = writeTranscript(tmp(), repo);
  const input = { session_id: "resume-3", transcript_path: transcript, cwd: repo };
  assert.equal(run(input, root).status, 0);
  appendLines(transcript, [
    { type: "assistant", message: { content: [{ type: "text", text: "nothing to do" }] }, timestamp: "2026-12-03T03:00:00.000Z" },
  ]);
  assert.equal(run(input, root).status, 0);
  assert.equal(listJson(root).length, 1);
  const state = JSON.parse(fs.readFileSync(path.join(root, ".state", "resume-3.json"), "utf8"));
  assert.deepEqual(state, { lastEnd: "2026-12-03T03:00:00.000Z" });
});

test("session-end: a resumed session does not repeat commits from the earlier part", () => {
  const repo = makeRepo();
  const root = tmp();
  const fwd = (p) => p.split(String.fromCharCode(92)).join("/");
  const at = (min) => new Date(Date.UTC(2026, 11, 1, 9, min)).toISOString();
  const commitAt = (iso, msg) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", msg],
      { cwd: repo, env: { ...process.env, GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso }, stdio: "ignore" },
    );
  const transcript = path.join(tmp(), "t.jsonl");
  const line = (min, content) => ({ type: "user", origin: { kind: "human" }, message: { content }, timestamp: at(min), cwd: fwd(repo) });
  fs.writeFileSync(transcript, [line(0, "first part"), line(10, "still first")].map((l) => JSON.stringify(l)).join("\n") + "\n");
  commitAt(at(5), "early commit");
  const input = { session_id: "resume-c", transcript_path: transcript, cwd: repo };
  assert.equal(run(input, root).status, 0);

  appendLines(transcript, [line(30, "second part"), line(40, "still second")]);
  commitAt(at(35), "late commit");
  assert.equal(run(input, root).status, 0);

  const recs = listJson(root).map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  assert.equal(recs.length, 2);
  const subjects = recs.map((r) => r.repos[0].commits.map((c) => c.subject));
  assert.deepEqual(subjects.sort((a, b) => a[0].localeCompare(b[0])), [["early commit"], ["late commit"]]);
});

test("session-end refuses a session id that is unsafe as a file name", () => {
  const repo = makeRepo();
  const root = tmp();
  const transcript = writeTranscript(tmp(), repo);
  for (const bad of ["../escape", "a/b", "", 42]) {
    const r = run({ session_id: bad, transcript_path: transcript, cwd: repo }, root);
    assert.equal(r.status, 0);
  }
  assert.deepEqual(listJson(root), []);
  assert.ok(!fs.existsSync(path.join(root, ".state")));
  assert.ok(!fs.existsSync(path.join(path.dirname(root), "escape.json")));
  const log = fs.readFileSync(path.join(root, "errors.log"), "utf8").trim().split("\n");
  assert.equal(log.length, 4);
  for (const l of log) assert.match(l, /session id/);
});
