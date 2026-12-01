import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import {
  worklogRoot, localDate, projectDir, rawDir, doneDir, slugProject,
} from "../skills/worklog/lib/paths.mjs";

test("worklogRoot honours CLAUDE_WORKLOG_DIR", () => {
  assert.equal(worklogRoot({ CLAUDE_WORKLOG_DIR: "/x" }), "/x");
});

test("worklogRoot defaults to ~/.claude-worklog", () => {
  assert.ok(worklogRoot({}).endsWith(".claude-worklog"));
});

test("localDate formats local time as YYYY-MM-DD", () => {
  assert.equal(localDate(new Date(2026, 10, 30, 23, 59)), "2026-11-30");
  assert.equal(localDate(new Date(2026, 0, 5, 0, 0)), "2026-01-05");
});

test("slugProject normalises names", () => {
  assert.equal(slugProject("Terminal Brand!"), "terminal-brand");
  assert.equal(slugProject(""), "default");
  assert.equal(slugProject("a.b_c-d"), "a.b_c-d");
});

test("slugProject never returns a dot name", () => {
  for (const n of [".", "..", "...", "./..", "-.-", ". .", ".state"]) {
    const s = slugProject(n);
    assert.ok(!s.startsWith("."), `${n} -> ${s}`);
    assert.ok(!/^\.+$/.test(s), `${n} -> ${s}`);
  }
  assert.equal(slugProject(".."), "default");
  assert.equal(slugProject("."), "default");
  assert.equal(slugProject(".github"), "github");
});

test("directory helpers nest under root/project", () => {
  assert.equal(projectDir("/r", "p"), path.join("/r", "p"));
  assert.equal(rawDir("/r", "p", "2026-11-30"), path.join("/r", "p", "raw", "2026-11-30"));
  assert.equal(doneDir("/r", "p"), path.join("/r", "p", "raw", ".done"));
});
