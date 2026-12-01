import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig, saveConfig, projectFor } from "../skills/worklog/lib/config.mjs";
import { slugProject } from "../skills/worklog/lib/paths.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "worklog-"));

test("missing config loads defaults", () => {
  assert.deepEqual(loadConfig(tmp()), { version: 1, capturePrompts: true, projects: {} });
});

test("corrupt config loads defaults", () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, "config.json"), "{not json");
  assert.deepEqual(loadConfig(root), { version: 1, capturePrompts: true, projects: {} });
});

test("save then load round-trips and leaves no temp files", () => {
  const root = path.join(tmp(), "nested");
  const cfg = { version: 1, capturePrompts: false, projects: { "github.com/a/b": "x" } };
  saveConfig(root, cfg);
  assert.deepEqual(loadConfig(root), cfg);
  assert.deepEqual(fs.readdirSync(root), ["config.json"]);
});

test("projectFor prefers mapping, else slug of repo name", () => {
  const cfg = { projects: { "github.com/a/b": "x" } };
  assert.equal(projectFor(cfg, "github.com/a/b", "b"), "x");
  assert.equal(projectFor(cfg, "github.com/c/d", "My Repo"), slugProject("My Repo"));
});

test("projectFor slugs a hand-edited mapping so it cannot escape the root", () => {
  const cfg = { projects: { a: "..", b: "../../etc", c: "Nice Name", d: 42, e: "" } };
  assert.equal(projectFor(cfg, "a", "repo-a"), "default");
  assert.equal(projectFor(cfg, "b", "repo-b"), slugProject("../../etc"));
  assert.ok(!projectFor(cfg, "b", "repo-b").includes("/"));
  assert.ok(!projectFor(cfg, "b", "repo-b").startsWith("."));
  assert.equal(projectFor(cfg, "c", "repo-c"), "nice-name");
  assert.equal(projectFor(cfg, "d", "repo-d"), "repo-d", "a non-string mapping is ignored");
  assert.equal(projectFor(cfg, "e", "repo-e"), "repo-e", "an empty mapping is ignored");
});
