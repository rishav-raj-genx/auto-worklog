import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const scripts = path.join(repoRoot, "skills", "worklog", "scripts");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(repoRoot, rel), "utf8"));
const readText = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

function frontMatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  assert.ok(m, "front matter block");
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) out[kv[1]] = kv[2].replace(/^"(.*)"$/, "$1");
  }
  return out;
}

const HOOK = /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/([^"$]+\.mjs)"$/;

test("hooks.json registers SessionStart and SessionEnd with one plugin-root command each", () => {
  const { hooks } = readJson("hooks/hooks.json");
  assert.deepEqual(Object.keys(hooks).sort(), ["SessionEnd", "SessionStart"]);
  const expected = { SessionStart: "session-start.mjs", SessionEnd: "session-end.mjs" };
  for (const [event, groups] of Object.entries(hooks)) {
    const all = groups.flatMap((g) => g.hooks);
    assert.equal(all.length, 1, event);
    const [h] = all;
    assert.equal(h.type, "command");
    assert.equal(h.timeout, 10);
    const m = HOOK.exec(h.command);
    assert.ok(m, `${event} command shape: ${h.command}`);
    assert.equal(m[1], `skills/worklog/scripts/${expected[event]}`);
    assert.ok(fs.statSync(path.join(repoRoot, m[1])).isFile(), m[1]);
  }
});

test("plugin.json has name, description and license", () => {
  const p = readJson(".claude-plugin/plugin.json");
  assert.equal(p.name, "auto-worklog");
  assert.equal(p.homepage, "https://github.com/seuthootDev/auto-worklog");
  assert.match(p.description, /^Reads each session's transcript when it ends/);
  assert.match(p.description, /~\/\.claude-worklog/);
  assert.match(p.description, /Nothing leaves your machine except what Claude reads into the conversation\.$/);
  assert.equal(p.license, "MIT");
  for (const k of ["worklog", "work log", "daily log", "documentation", "memory"]) {
    assert.ok(p.keywords.includes(k), k);
  }
});

test("package.json, marketplace.json and the README agree with plugin.json", () => {
  const p = readJson(".claude-plugin/plugin.json");
  const m = readJson(".claude-plugin/marketplace.json");
  const pkg = readJson("package.json");
  assert.equal(pkg.name, p.name);
  assert.equal(pkg.version, p.version);
  assert.match(m.plugins[0].description, /transcript/);
  const readme = readText("README.md");
  assert.ok(readme.startsWith(`# ${p.name}\n`));
  assert.ok(readme.includes(`/plugin marketplace add seuthootDev/${p.name}\n`));
  assert.ok(readme.includes(`/plugin install ${p.name}@${m.name}\n`));
  assert.ok(readme.includes(`/plugin uninstall ${p.name}@${m.name}\n`));
  assert.match(readme, /reads the session transcript/i);
  assert.match(readme, /only affects records written after you set it/);
  assert.match(readme, /outside a git repo[^.]*all projects/);
});

test("SKILL.md 'Never' rule limits reading the log to work-log requests and listed tasks", () => {
  const skill = readText("skills/worklog/SKILL.md");
  assert.ok(
    skill.includes(
      "- Never organise or read the log for a request that is neither about the work log nor related to a listed task.",
    ),
  );
});

test("marketplace.json lists the plugin from the repo root", () => {
  const m = readJson(".claude-plugin/marketplace.json");
  assert.equal(m.name, "auto-worklog");
  assert.equal(m.plugins.length, 1);
  assert.equal(m.plugins[0].name, "auto-worklog");
  assert.equal(m.plugins[0].source, "./");
});

test("SKILL.md and the command have front matter", () => {
  const skill = frontMatter(readText("skills/worklog/SKILL.md"));
  assert.equal(skill.name, "worklog");
  assert.match(skill.description, /^Read, organise and answer questions/);
  const cmd = frontMatter(readText("commands/worklog.md"));
  assert.equal(cmd.description, "Organise and show today's work log for this project.");
});

test("every shipped file is under 256 KiB", () => {
  const skip = new Set([".git", ".superpowers", "node_modules"]);
  const big = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (fs.statSync(p).size >= 256 * 1024) big.push(p);
    }
  };
  walk(repoRoot);
  assert.deepEqual(big, []);
});

// --- end-to-end: hooks as Claude Code would run them, plus the skill's documented formats ---

let hasGit = true;
try {
  execFileSync("git", ["--version"], { stdio: "ignore" });
} catch {
  hasGit = false;
}

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "worklog-")));
const fwd = (p) => p.split(path.sep).join("/");

function node(script, args, { input, root, cwd }) {
  return spawnSync(process.execPath, [path.join(scripts, script), ...args], {
    input,
    cwd,
    env: { ...process.env, CLAUDE_WORKLOG_DIR: root },
    encoding: "utf8",
  });
}

function startContext(root, repo) {
  const r = node("session-start.mjs", [], {
    input: JSON.stringify({ session_id: "next", cwd: repo, hook_event_name: "SessionStart" }),
    root,
  });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  return out.hookSpecificOutput.additionalContext;
}

function skillBlocks() {
  const text = readText("skills/worklog/SKILL.md");
  return [...text.matchAll(/```(?:markdown|md)?\r?\n([\s\S]*?)```/g)].map((m) => m[1]);
}

test("SessionEnd then SessionStart: a session shows up as unorganised, then as organised", { skip: !hasGit && "git missing" }, () => {
  const repo = tmp();
  execFileSync("git", ["init", "-q"], { cwd: repo });
  const root = tmp();
  const t = new Date().toISOString();
  const lines = [
    { type: "user", origin: { kind: "human" }, message: { content: "Add a retry to the uploader" }, timestamp: t, cwd: fwd(repo) },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: `${fwd(repo)}/src/upload.js` } }] }, timestamp: t },
  ];
  const transcript = path.join(tmp(), "t.jsonl");
  fs.writeFileSync(transcript, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");

  const end = node("session-end.mjs", [], {
    input: JSON.stringify({ session_id: "smoke-1", transcript_path: transcript, cwd: repo, hook_event_name: "SessionEnd" }),
    root,
  });
  assert.equal(end.status, 0, end.stderr);
  assert.ok(!fs.existsSync(path.join(root, "errors.log")), "no hook errors");

  const before = startContext(root, repo);
  assert.match(before, /^- \(unorganised\) \d{4}-\d{2}-\d{2}.* · Add a retry to the uploader · /m);
  assert.match(before.split("\n").at(-1), /worklog skill/);

  // Organise the way SKILL.md teaches: write the day log and index from its examples, then `done`.
  const { project } = JSON.parse(node("worklog.mjs", ["where", "--cwd", repo], { root }).stdout);
  const pending = JSON.parse(node("worklog.mjs", ["pending", "--project", project], { root }).stdout);
  assert.equal(pending.length, 1);
  const blocks = skillBlocks();
  const dayLog = blocks.find((b) => b.startsWith("# "));
  const indexLine = blocks.find((b) => b.startsWith("- "));
  assert.ok(dayLog && indexLine, "SKILL.md has a day-log example and an index-line example");
  const dayFile = /^# .+ · (\d{4}-\d{2}-\d{2})$/m.exec(dayLog);
  assert.ok(dayFile, "day-log heading is '# <project> · <date>'");
  assert.match(indexLine.trim(), /^- \d{4}-\d{2}-\d{2} · [^·]+ · [^·]+$/);
  fs.writeFileSync(path.join(root, project, `${dayFile[1]}.md`), dayLog);
  fs.writeFileSync(path.join(root, project, "index.md"), indexLine);
  const done = node("worklog.mjs", ["done", project, pending[0].file], { root });
  assert.deepEqual(JSON.parse(done.stdout), { moved: 1 });

  const after = startContext(root, repo);
  assert.doesNotMatch(after, /\(unorganised\)/);
  assert.ok(after.includes(indexLine.trim().split(" · ")[1]), "index task title is shown");
  assert.match(after, new RegExp(`^Open at end of ${dayFile[1]}: `, "m"));
});
