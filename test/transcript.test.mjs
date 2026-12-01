import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseTranscript } from "../skills/worklog/lib/transcript.mjs";

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "transcript.jsonl");

function tmpFile(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "worklog-"));
  const file = path.join(dir, "t.jsonl");
  fs.writeFileSync(file, lines.join("\n") + "\n");
  return { dir, file };
}

function humanLine(text) {
  return JSON.stringify({ type: "user", origin: { kind: "human" }, message: { content: text } });
}

test("parses the fixture", async () => {
  const p = await parseTranscript(fixture, { capturePrompts: true });
  assert.equal(p.title, "Fix login bug and add test");
  assert.deepEqual(p.prompts, ["로그인 버그를 고쳐줘", "Now add a test"]);
  assert.deepEqual(p.editedFiles, ["/work/demo/src/login.js", "/work/demo/test/login.test.js"]);
  assert.deepEqual(p.bashCommands, ['gh pr create --title "Fix login" --body done']);
  assert.deepEqual(p.prLinks, [{ number: 6, url: "https://github.com/owner/repo/pull/6", repo: "owner/repo" }]);
  assert.equal(p.start, "2026-12-01T09:00:00.000Z");
  assert.equal(p.end, "2026-12-01T09:20:00.000Z");
  assert.equal(p.cwd, "/work/demo");
});

test("capturePrompts:false gives no prompts", async () => {
  const p = await parseTranscript(fixture, { capturePrompts: false });
  assert.deepEqual(p.prompts, []);
  assert.equal(p.title, "Fix login bug and add test");
});

test("caps a 300-char Korean prompt at 200 code points", async () => {
  const { dir, file } = tmpFile([humanLine("가".repeat(300))]);
  try {
    const p = await parseTranscript(file, { capturePrompts: true });
    assert.equal(p.prompts.length, 1);
    assert.equal(Array.from(p.prompts[0]).length, 200);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("capping never leaves a lone surrogate", async () => {
  const { dir, file } = tmpFile([humanLine("a" + "😀".repeat(250))]);
  try {
    const p = await parseTranscript(file, { capturePrompts: true });
    const out = p.prompts[0];
    assert.equal(Array.from(out).length, 200);
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(out));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("keeps only the first 30 prompts", async () => {
  const lines = Array.from({ length: 45 }, (_, i) => humanLine(`prompt ${i}`));
  const { dir, file } = tmpFile(lines);
  try {
    const p = await parseTranscript(file, { capturePrompts: true });
    assert.equal(p.prompts.length, 30);
    assert.equal(p.prompts[0], "prompt 0");
    assert.equal(p.prompts[29], "prompt 29");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("skips pasted_content, command and empty-first-line prompts", async () => {
  const { dir, file } = tmpFile([
    humanLine("<pasted_content id=1>big</pasted_content>"),
    humanLine("<command-name>/clear</command-name>"),
    humanLine("   \n"),
    humanLine("\n\n  real one\nsecond"),
  ]);
  try {
    const p = await parseTranscript(file, { capturePrompts: true });
    assert.deepEqual(p.prompts, ["real one"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("empty transcript gives empty defaults", async () => {
  const { dir, file } = tmpFile([""]);
  try {
    const p = await parseTranscript(file, { capturePrompts: true });
    assert.deepEqual(p, {
      title: "", start: "", end: "", cwd: "",
      prompts: [], editedFiles: [], bashCommands: [], prLinks: [],
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("since: ignores entries at or before the mark and keeps later ones", async () => {
  const p = await parseTranscript(fixture, { capturePrompts: true, since: "2026-12-01T09:10:00.000Z" });
  assert.deepEqual(p.prompts, []);
  assert.deepEqual(p.editedFiles, ["/work/demo/test/login.test.js", "/work/demo/src/login.js"]);
  assert.deepEqual(p.bashCommands, ['gh pr create --title "Fix login" --body done']);
  assert.deepEqual(p.prLinks, [{ number: 6, url: "https://github.com/owner/repo/pull/6", repo: "owner/repo" }]);
  assert.equal(p.start, "2026-12-01T09:15:00.000Z");
  assert.equal(p.end, "2026-12-01T09:20:00.000Z");
  assert.equal(p.title, "Fix login bug and add test", "latest title is kept");
  assert.equal(p.cwd, "/work/demo", "cwd still comes from the first entry that has one");
});

test("since at the last entry gives nothing new, and untimestamped pr-links before new entries are dropped", async () => {
  const p = await parseTranscript(fixture, { capturePrompts: true, since: "2026-12-01T09:20:00.000Z" });
  assert.equal(p.start, "");
  assert.equal(p.end, "");
  assert.deepEqual(p.prompts, []);
  assert.deepEqual(p.editedFiles, []);
  assert.deepEqual(p.bashCommands, []);
  assert.deepEqual(p.prLinks, []);
});

test("a token cut by the 200 code point cap is still redacted", async () => {
  const token = "ghp_" + "aB3".repeat(12);
  // The token starts at code point 182 and would be cut to "ghp_aB3aB3aB3aB3a" by the cap.
  const { dir, file } = tmpFile([humanLine("x".repeat(181) + " " + token)]);
  try {
    const p = await parseTranscript(file, { capturePrompts: true });
    assert.equal(p.prompts[0], "x".repeat(181) + " [redacted]");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("an unparseable since is ignored", async () => {
  const p = await parseTranscript(fixture, { capturePrompts: true, since: "not a date" });
  assert.equal(p.start, "2026-12-01T09:00:00.000Z");
  assert.equal(p.prompts.length, 2);
});

test("parses a synthetic 50 MB transcript in under 2000 ms", { timeout: 20000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "worklog-"));
  const file = path.join(dir, "big.jsonl");
  try {
    const filler = "lorem ipsum dolor sit amet ".repeat(400);
    const block = [
      JSON.stringify({ type: "assistant", timestamp: "2026-12-01T09:00:00.000Z", message: { content: [{ type: "text", text: filler }, { type: "tool_use", name: "Edit", input: { file_path: "/work/demo/a.js", new_string: filler } }] } }),
      JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: filler }] } }),
      JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name: "Bash", input: { command: "ls", description: filler } }] } }),
    ].join("\n") + "\n";
    const target = 50 * 1024 * 1024;
    const fd = fs.openSync(file, "w");
    const chunk = block.repeat(20);
    let written = 0;
    while (written < target) written += fs.writeSync(fd, chunk);
    fs.closeSync(fd);

    const t0 = performance.now();
    const p = await parseTranscript(file, { capturePrompts: true });
    const ms = performance.now() - t0;
    assert.ok(ms < 2000, `parse took ${ms.toFixed(0)} ms`);
    assert.deepEqual(p.editedFiles, ["/work/demo/a.js"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
