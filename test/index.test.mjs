import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startText, clampLines, GUIDANCE } from "../skills/worklog/lib/index.mjs";
import { loadConfig } from "../skills/worklog/lib/config.mjs";
import { localDate, slugProject } from "../skills/worklog/lib/paths.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, "..", "skills", "worklog", "scripts", "session-start.mjs");

function tmp() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "worklog-")));
}
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}
function rawRec(root, project, date, id, rec) {
  write(path.join(root, project, "raw", date, `${id}.json`), JSON.stringify({ v: 1, project, sessionId: id, ...rec }));
}
function hhmm(iso) {
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}
const repo = { id: "github.com/o/demo", name: "demo" };

test("no history gives empty string", () => {
  const root = tmp();
  assert.equal(startText(root, loadConfig(root), repo), "");
});

test("index plus raw records stays within 12 lines and marks the repo", () => {
  const root = tmp();
  const idx = [];
  for (let i = 10; i >= 1; i--) idx.push(`- 2026-11-${String(i).padStart(2, "0")} · task ${i} · demo, other`);
  write(path.join(root, "demo", "index.md"), "# Index\n\n" + idx.join("\n") + "\n");
  for (let i = 0; i < 5; i++) {
    rawRec(root, "demo", "2026-12-01", `s${i}`, {
      title: `raw ${i}`,
      start: `2026-12-01T0${i}:00:00.000Z`,
      end: `2026-12-01T0${i}:30:00.000Z`,
      repos: [{ name: "demo" }],
    });
  }
  write(path.join(root, "demo", ".keep"), "");
  rawRec(root, "demo", ".done", "old", { title: "done one", end: "2026-12-01T09:00:00.000Z", repos: [] });
  const text = startText(root, loadConfig(root), repo);
  const lines = text.split("\n");
  assert.ok(lines.length <= 12, text);
  assert.equal(lines[0], '[worklog] Recent work in project "demo" (* = this repo):');
  assert.match(lines[1], /^Log folder: \S*\/demo \(details for a task are in <date>\.md there\)$/);
  assert.ok(!lines[1].includes("\\"), "forward slashes only");
  assert.equal(lines[2], "- 2026-11-10 · task 10 · demo*, other");
  assert.equal(lines.filter((l) => l.startsWith("- 2026-11")).length, 6);
  assert.equal(lines[lines.length - 1], GUIDANCE);
  assert.ok(lines.some((l) => l.includes("(unorganised)")));
  assert.ok(!text.includes("done one"));
  assert.ok(text.includes("raw 4"), "newest raw first");
});

test("raw records alone are unorganised, newest first, with local time", () => {
  const root = tmp();
  const end = "2026-12-01T10:15:00.000Z";
  rawRec(root, "demo", "2026-12-01", "a", { title: "", prompts: ["first prompt"], start: end, end, repos: [{ name: "demo" }] });
  rawRec(root, "demo", "2026-11-30", "b", { title: "older", end: "2026-11-30T10:00:00.000Z", repos: [{ name: "demo" }] });
  const lines = startText(root, loadConfig(root), repo).split("\n");
  assert.equal(lines[2], `- (unorganised) 2026-12-01 ${hhmm(end)} · first prompt · demo`);
  assert.match(lines[3], /^- \(unorganised\) 2026-11-30 \d\d:\d\d · older · demo$/);
});

test("long titles are cut to 80 chars", () => {
  const root = tmp();
  rawRec(root, "demo", "2026-12-01", "a", { title: "x".repeat(200), end: "2026-12-01T10:00:00.000Z", repos: [{ name: "demo" }] });
  const line = startText(root, loadConfig(root), repo).split("\n")[2];
  assert.ok(line.includes(" · " + "x".repeat(80) + " · "));
});

test("open items come from the newest day file", () => {
  const root = tmp();
  write(path.join(root, "demo", "2026-11-30.md"), "## Open at end of day\n- old\n");
  write(
    path.join(root, "demo", "2026-12-01.md"),
    "## Done\n- skip me\n\n## Open at end of day\n- a\n- b\n- c\n- d\n\n## Notes\n- nope\n",
  );
  const text = startText(root, loadConfig(root), repo);
  assert.ok(text.includes("Open at end of 2026-12-01: a; b; c\n"));
  assert.ok(!text.includes("skip me") && !text.includes("nope"));
});

test("script prints nothing outside a repo", () => {
  const root = tmp();
  const r = spawnSync("node", [script], {
    input: JSON.stringify({ cwd: tmp() }),
    env: { ...process.env, CLAUDE_WORKLOG_DIR: root },
    encoding: "utf8",
  });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("script prints hook JSON inside a repo with history", () => {
  const root = tmp();
  const dir = tmp();
  execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
  const name = path.basename(dir);
  const today = localDate(new Date());
  // The plugin files a repo under its slugged (lower-case) project name; case matters on Linux.
  write(path.join(root, slugProject(name), "index.md"), `- ${today} · did a thing · ${name}\n`);
  const r = spawnSync("node", [script], {
    input: JSON.stringify({ cwd: dir }),
    env: { ...process.env, CLAUDE_WORKLOG_DIR: root },
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  assert.ok(out.hookSpecificOutput.additionalContext.includes(`${name}*`));
});

test("script prints nothing with no history", () => {
  const root = tmp();
  const dir = tmp();
  execFileSync("git", ["init", "-q"], { cwd: dir, stdio: "ignore" });
  const r = spawnSync("node", [script], {
    input: JSON.stringify({ cwd: dir }),
    env: { ...process.env, CLAUDE_WORKLOG_DIR: root },
    encoding: "utf8",
  });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

test("newlines in names, dates and index lines never exceed 12 lines", () => {
  const root = tmp();
  write(path.join(root, "demo", "index.md"), "- 2026-11-01 · t · demo\u2028x\n".repeat(8));
  rawRec(root, "demo", "2026-12-01", "a", {
    title: "t\nu",
    end: "2026-12-01T10:00:00.000Z",
    repos: [{ name: "demo\nA\nB\nC\nD\nE\nF\nG\nH\nI\nJ\nK" }],
  });
  const lines = startText(root, loadConfig(root), repo).split("\n");
  assert.ok(lines.length <= 12, lines.join("|"));
  assert.equal(lines[lines.length - 1], GUIDANCE);
  const text = startText(root, loadConfig(root), repo);
  assert.ok(text.includes("demo A B C"));
});

test("a malformed record is skipped over, not fatal", () => {
  const root = tmp();
  write(path.join(root, "demo", "index.md"), "- 2026-11-01 · t · demo\n");
  rawRec(root, "demo", "2026-12-01", "a", { title: "bad1", end: "2026-12-01T10:00:00.000Z", repos: { name: "x" } });
  rawRec(root, "demo", "2026-12-01", "b", { title: "bad2", end: "2026-12-01T11:00:00.000Z", repos: [null, 5, { name: "ok" }] });
  const text = startText(root, loadConfig(root), repo);
  assert.ok(text.includes("- 2026-11-01 · t · demo*"));
  assert.ok(text.includes("bad1") && text.includes("bad2"));
  assert.ok(text.includes("· ok"));
});

test("clampLines yields exactly 12 lines with guidance last", () => {
  const many = Array.from({ length: 20 }, (_, i) => `- l${i}`);
  many.splice(3, 0, GUIDANCE);
  const lines = clampLines(many).split("\n");
  assert.equal(lines.length, 12);
  assert.equal(lines[0], "- l0");
  assert.equal(lines[10], "- l10");
  assert.equal(lines[11], GUIDANCE);
  assert.equal(lines.filter((l) => l === GUIDANCE).length, 1);
});

test("an unorganised record with no title and no prompts shows (no title)", () => {
  const root = tmp();
  const end = "2026-12-01T10:15:00.000Z";
  rawRec(root, "demo", "2026-12-01", "z", { title: "", prompts: [], start: end, end, repos: [{ name: "demo" }] });
  const lines = startText(root, loadConfig(root), repo).split("\n");
  assert.equal(lines[2], `- (unorganised) 2026-12-01 ${hhmm(end)} · (no title) · demo`);
});

// Records which files and folders under `dir` index.mjs touches while `fn` runs.
function watchReads(fn) {
  const seen = [];
  const origRead = fs.readFileSync;
  const origList = fs.readdirSync;
  fs.readFileSync = function (p, ...rest) {
    seen.push(String(p));
    return origRead.call(this, p, ...rest);
  };
  fs.readdirSync = function (p, ...rest) {
    seen.push(String(p));
    return origList.call(this, p, ...rest);
  };
  try {
    return { result: fn(), seen };
  } finally {
    fs.readFileSync = origRead;
    fs.readdirSync = origList;
  }
}

test("unorganised records are read newest folder first and stop after 12 records", () => {
  const root = tmp();
  for (let d = 1; d <= 20; d++) {
    const date = `2026-11-${String(d).padStart(2, "0")}`;
    rawRec(root, "demo", date, `s${d}`, { title: `day ${d}`, end: `${date}T10:00:00.000Z`, repos: [{ name: "demo" }] });
  }
  // A corrupt, oversized record in the oldest folder must never be reached.
  write(path.join(root, "demo", "raw", "2026-11-01", "huge.json"), "{" + "x".repeat(2 * 1024 * 1024));
  const { result, seen } = watchReads(() => startText(root, loadConfig(root), repo));
  const lines = result.split("\n");
  assert.ok(lines.length <= 12);
  assert.ok(lines[2].includes("day 20"), lines[2]);
  const touched = seen.filter((p) => /[\\/]raw[\\/]2026-11-\d\d/.test(p));
  const days = new Set(touched.map((p) => /2026-11-(\d\d)/.exec(p)[1]));
  assert.equal(days.size, 12, `read ${days.size} folders: ${[...days].sort()}`);
  assert.ok(!days.has("01") && !days.has("08"), [...days].sort().join(","));
});

test("unorganised scan looks at no more than the newest 14 date folders", () => {
  const root = tmp();
  rawRec(root, "demo", "2026-10-01", "old", { title: "ancient", end: "2026-10-01T10:00:00.000Z", repos: [{ name: "demo" }] });
  for (let d = 1; d <= 20; d++) fs.mkdirSync(path.join(root, "demo", "raw", `2026-11-${String(d).padStart(2, "0")}`), { recursive: true });
  const { result, seen } = watchReads(() => startText(root, loadConfig(root), repo));
  assert.equal(result, "");
  const days = new Set(seen.map((p) => /[\\/]raw[\\/](\d{4}-\d\d-\d\d)/.exec(p)?.[1]).filter(Boolean));
  assert.equal(days.size, 14, [...days].sort().join(","));
  assert.ok(!days.has("2026-10-01"));
});

test("every printed line is capped at 200 code points", () => {
  const root = tmp();
  write(path.join(root, "demo", "index.md"), `- 2026-11-01 · ${"가".repeat(400)} · demo\n`);
  write(path.join(root, "demo", "2026-11-01.md"), `## Open at end of day\n- ${"😀".repeat(300)}\n- second\n`);
  const lines = startText(root, loadConfig(root), repo).split("\n");
  for (const l of lines) assert.ok(Array.from(l).length <= 200, `${Array.from(l).length}: ${l.slice(0, 40)}`);
  assert.ok(lines.some((l) => l.startsWith("- 2026-11-01 · 가")));
  assert.ok(lines.some((l) => l.startsWith("Open at end of 2026-11-01: 😀")));
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(lines.join("\n")), "no lone surrogate");
});
