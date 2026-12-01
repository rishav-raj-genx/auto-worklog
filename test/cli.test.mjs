import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../skills/worklog/scripts/worklog.mjs", import.meta.url));

let hasGit = true;
try {
  execFileSync("git", ["--version"], { stdio: "ignore" });
} catch {
  hasGit = false;
}
const gitSkip = hasGit ? false : "git is not available";

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "worklog-"));

function run(root, args, opts = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    env: { ...process.env, CLAUDE_WORKLOG_DIR: root },
    encoding: "utf8",
    cwd: opts.cwd,
  });
  let json = null;
  try {
    json = JSON.parse(r.stdout);
  } catch {}
  return { status: r.status, stdout: r.stdout, json };
}

function makeRepo() {
  const repo = tmpDir();
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "init", "-q"],
    { cwd: repo },
  );
  return repo;
}

function putRaw(root, project, date, id, extra = {}, sub = "") {
  const dir = path.join(root, project, "raw", sub, date);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.json`);
  fs.writeFileSync(file, JSON.stringify({ v: 1, project, sessionId: id, repos: [], ...extra }));
  return file;
}

test("pending --all lists raw files oldest first, skipping .done", () => {
  const root = tmpDir();
  const b = putRaw(root, "p", "2026-11-02", "b");
  const a = putRaw(root, "q", "2026-11-01", "a");
  putRaw(root, "p", "2026-10-01", "old", {}, ".done");
  const r = run(root, ["pending", "--all"]);
  assert.equal(r.status, 0);
  assert.deepEqual(r.json, [
    { project: "q", date: "2026-11-01", file: fwd(a) },
    { project: "p", date: "2026-11-02", file: fwd(b) },
  ]);
});

const fwd = (p) => p.split(path.sep).join("/");
const back = (p) => p.split("/").join("\\");

test("pending prints file paths with forward slashes", () => {
  const root = tmpDir();
  putRaw(root, "p", "2026-11-02", "b");
  const r = run(root, ["pending", "--project", "p"]);
  assert.equal(r.json.length, 1);
  assert.ok(!r.json[0].file.includes("\\"), r.json[0].file);
  assert.ok(r.json[0].file.endsWith("/p/raw/2026-11-02/b.json"), r.json[0].file);
});

test("done accepts paths with forward or back slashes", () => {
  const root = tmpDir();
  const a = putRaw(root, "p", "2026-11-01", "a");
  const b = putRaw(root, "p", "2026-11-02", "b");
  const r = run(root, ["done", "p", fwd(a), back(fwd(b))]);
  assert.equal(r.status, 0, r.stdout);
  assert.deepEqual(r.json, { moved: 2 });
  assert.ok(fs.existsSync(path.join(root, "p", "raw", ".done", "2026-11-01", "a.json")));
  assert.ok(fs.existsSync(path.join(root, "p", "raw", ".done", "2026-11-02", "b.json")));
});

test("done accepts the paths pending printed", () => {
  const root = tmpDir();
  putRaw(root, "p", "2026-11-01", "a");
  const files = run(root, ["pending", "--project", "p"]).json.map((e) => e.file);
  assert.deepEqual(run(root, ["done", "p", ...files]).json, { moved: 1 });
});

test("pending --project filters to one project", () => {
  const root = tmpDir();
  putRaw(root, "q", "2026-11-01", "a");
  const b = putRaw(root, "p", "2026-11-02", "b");
  const r = run(root, ["pending", "--project", "p"]);
  assert.deepEqual(r.json, [{ project: "p", date: "2026-11-02", file: fwd(b) }]);
});

test("pending without repo or flag exits 1", () => {
  const root = tmpDir();
  const r = run(root, ["pending"], { cwd: tmpDir() });
  assert.equal(r.status, 1);
  assert.ok(r.json.error);
});

test("done moves files into raw/.done/<date>/ and pending becomes empty", () => {
  const root = tmpDir();
  const a = putRaw(root, "p", "2026-11-01", "a");
  const b = putRaw(root, "p", "2026-11-02", "b");
  const r = run(root, ["done", "p", a, b]);
  assert.equal(r.status, 0);
  assert.deepEqual(r.json, { moved: 2 });
  assert.equal(fs.existsSync(a), false);
  assert.ok(fs.existsSync(path.join(root, "p", "raw", ".done", "2026-11-01", "a.json")));
  assert.ok(fs.existsSync(path.join(root, "p", "raw", ".done", "2026-11-02", "b.json")));
  assert.deepEqual(run(root, ["pending", "--all"]).json, []);
});

test("done refuses files outside the project raw folder", () => {
  const root = tmpDir();
  const outside = path.join(tmpDir(), "x.json");
  fs.writeFileSync(outside, "{}");
  const other = putRaw(root, "q", "2026-11-01", "a");
  for (const f of [outside, other]) {
    const r = run(root, ["done", "p", f]);
    assert.equal(r.status, 1);
    assert.ok(r.json.error);
    assert.ok(fs.existsSync(f));
  }
});

test("assign then where reflects the new project", { skip: gitSkip }, () => {
  const root = tmpDir();
  const repo = makeRepo();
  const before = run(root, ["where", "--cwd", repo]);
  assert.equal(before.status, 0);
  assert.equal(before.json.root, root);
  assert.equal(before.json.project, slugOf(repo));
  const r = run(root, ["assign", repo, "My Proj"]);
  assert.equal(r.status, 0);
  assert.equal(r.json.project, "my-proj");
  assert.equal(r.json.repoId, before.json.repo.id);
  const after = run(root, ["where", "--cwd", repo]);
  assert.equal(after.json.project, "my-proj");
  assert.equal(after.json.repo.name, path.basename(repo));
});

test("assign accepts a bare repo id", () => {
  const root = tmpDir();
  const r = run(root, ["assign", "github.com/o/r", "Alpha"]);
  assert.deepEqual(r.json, { repoId: "github.com/o/r", project: "alpha" });
});

test("where outside a repo gives null project and repo", () => {
  const root = tmpDir();
  const r = run(root, ["where", "--cwd", tmpDir()]);
  assert.equal(r.status, 0);
  assert.deepEqual(r.json, { root, project: null, repo: null });
});

test("projects lists newest first with repo names from records and index", () => {
  const root = tmpDir();
  putRaw(root, "old", "2026-10-01", "a", { repos: [{ id: "x", name: "alpha" }] });
  putRaw(root, "old", "2026-09-01", "b", { repos: [{ id: "y", name: "beta" }] }, ".done");
  fs.writeFileSync(path.join(root, "old", "index.md"), "- 2026-09-01 · did it · gamma, alpha\n");
  putRaw(root, "new", "2026-11-01", "c", { repos: [{ id: "z", name: "delta" }] });
  fs.mkdirSync(path.join(root, "md"), { recursive: true });
  fs.writeFileSync(path.join(root, "md", "2026-12-01.md"), "# x\n");
  const r = run(root, ["projects"]);
  assert.equal(r.status, 0);
  assert.deepEqual(
    r.json.map((p) => [p.project, p.lastDate]),
    [
      ["md", "2026-12-01"],
      ["new", "2026-11-01"],
      ["old", "2026-10-01"],
    ],
  );
  assert.deepEqual(r.json[1].repos, ["delta"]);
  assert.deepEqual(r.json[2].repos, ["alpha", "beta", "gamma"]);
});

test("unknown subcommand exits 1 with an error", () => {
  const r = run(tmpDir(), ["frobnicate"]);
  assert.equal(r.status, 1);
  assert.ok(r.json.error);
  assert.equal(run(tmpDir(), []).status, 1);
});

function slugOf(repo) {
  return path.basename(repo).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
}
