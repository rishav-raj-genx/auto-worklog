# claude-worklog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Claude Code plugin that records every session automatically and shows a short, project-scoped index of recent work at session start. Claude organises the records into daily logs only when they're needed.

**Architecture:**
- A `SessionEnd` hook parses the session transcript and local git, and writes raw JSON records per project. It is mechanical and uses no model.
- A `SessionStart` hook prints at most 12 lines of recent tasks for the current repo's project.
- A skill (`skills/worklog/SKILL.md`) and a small helper CLI let Claude organise raw records into `<project>/<date>.md` + `index.md`, answer "what's left", and regroup repos into projects.

**Tech Stack:**
- Plain ESM JavaScript (`.mjs`), Node ≥ 18, zero dependencies, no build step. The plugin installs from git and must run as-is, and reviewers read the source directly.
- Tests use `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-30-claude-worklog-design.md`

## Global Constraints

- Node ≥ 18. No runtime or dev dependencies. Every runtime file is a `.mjs` under `skills/worklog/`.
- No network calls anywhere. The only child processes are `git`.
- Storage root: `CLAUDE_WORKLOG_DIR` if set, else `<home>/.claude-worklog`.
- Hook commands are exactly `node "${CLAUDE_PLUGIN_ROOT}/skills/worklog/scripts/<file>.mjs"`. No inline programs, no other variables.
- Hooks never throw to Claude Code, and they always exit 0. Errors are appended to `<root>/errors.log`.
- The SessionEnd hook finishes in under 2 s on a 50 MB transcript. Transcripts are streamed line by line, never read whole.
- SessionStart output is at most 12 lines. It prints nothing outside a git repo or when there is no history.
- Prompt capture: the first non-empty line of each human prompt, at most 200 characters (counted as JS string length) and at most 30 prompts. It is off when config `capturePrompts` is `false`.
- Retention: delete `raw/.done/**` files older than 30 days. Never delete unorganised raw records or organised logs.
- Windows, macOS and Linux. Paths are compared after normalising to forward slashes, with the drive letter lower-cased on Windows.
- Each file is under 256 KiB. There is a README of at least 40 words and a LICENSE (MIT).

## Review Focus

1. **Windows paths:** `C:\Users\x\Repo\a.js` and `c:/users/x/repo/a.js` must resolve to the same repo and project. Tested in Task 2.
2. **Malformed or partial transcript lines** (the last line still being written, non-JSON lines) are skipped, never fatal. Tested in Task 3.
3. **Korean or multi-line pasted prompts:** keep only the first non-empty line. Prompts that start with `<pasted_content`, `<system-reminder>` or `<command-` are skipped, and capping must not split surrogate pairs. Tested in Task 3.
4. **Odd git states:** a repo with no remote, no commits, a detached HEAD, or `git` missing from PATH still gets a record, and nothing throws. Tested in Tasks 2 and 4.
5. **Large transcripts:** a synthetic 50 MB transcript is parsed in under 2 s. Tested in Task 3.

---

## File structure

```
claude-worklog/
├─ .claude-plugin/plugin.json        plugin manifest
├─ .claude-plugin/marketplace.json   lets users run /plugin marketplace add seuthootDev/claude-worklog
├─ hooks/hooks.json                  SessionStart + SessionEnd
├─ commands/worklog.md               /worklog slash command
├─ skills/worklog/
│  ├─ SKILL.md                       how Claude reads, organises, answers, regroups
│  ├─ lib/paths.mjs                  storage root, dates, project dirs
│  ├─ lib/config.mjs                 config.json load/save, repo → project
│  ├─ lib/repo.mjs                   git root, remote normalisation, repo identity, git log
│  ├─ lib/transcript.mjs             streaming transcript parser
│  ├─ lib/record.mjs                 build + write per-project raw records
│  ├─ lib/index.mjs                  SessionStart text
│  ├─ lib/retention.mjs              prune raw/.done older than 30 days
│  ├─ scripts/session-end.mjs        hook entry
│  ├─ scripts/session-start.mjs      hook entry
│  └─ scripts/worklog.mjs            helper CLI the skill calls
├─ test/*.test.mjs, test/fixtures/
├─ package.json  ("test": "node --test test/")
├─ README.md, LICENSE, .github/workflows/ci.yml
```

---

### Task 1: Scaffold, paths and config

**Files:**
- Create: `package.json`, `.gitignore`, `skills/worklog/lib/paths.mjs`, `skills/worklog/lib/config.mjs`
- Test: `test/paths.test.mjs`, `test/config.test.mjs`

**Interfaces:**
- Produces:
  - `worklogRoot(env = process.env): string`
  - `localDate(d: Date): string` returns `YYYY-MM-DD` in local time.
  - `projectDir(root, project): string`
  - `rawDir(root, project, date): string`
  - `doneDir(root, project): string`
  - `slugProject(name: string): string` lower-cases, turns anything other than `a-z0-9._-` into `-`, trims dashes, and falls back to `"default"`.
  - `loadConfig(root): {version:1, capturePrompts:boolean, projects: Record<repoId,string>}`. Defaults are `{version:1, capturePrompts:true, projects:{}}`. A missing or corrupt file returns the defaults.
  - `saveConfig(root, cfg): void` writes atomically: write a temp file, then rename.
  - `projectFor(cfg, repoId: string, repoName: string): string` returns the mapped project, or else `slugProject(repoName)`.

- [ ] **Step 1:** Run `git init` and create `package.json`:
  - `{"name":"claude-worklog","version":"0.1.0","private":true,"type":"module","engines":{"node":">=18"},"scripts":{"test":"node --test test/"},"license":"MIT"}`
  - Add a `.gitignore` with `node_modules/`.
- [ ] **Step 2:** Write failing tests:
  - `worklogRoot({CLAUDE_WORKLOG_DIR:"/x"})` returns `"/x"`. Otherwise the result ends with `.claude-worklog`.
  - `localDate(new Date(2026,10,30,23,59))` returns `"2026-11-30"`.
  - `slugProject("Terminal Brand!")` returns `"terminal-brand"`, and `slugProject("")` returns `"default"`.
  - A corrupt `config.json` loads as the defaults.
  - Save then load round-trips.
  - `projectFor({projects:{"github.com/a/b":"x"}},"github.com/a/b","b")` returns `"x"`, and an unmapped repo returns `slugProject(repoName)`.
- [ ] **Step 3:** Run `npm test`. Expected: the tests fail because the modules are missing.
- [ ] **Step 4:** Implement both modules.
- [ ] **Step 5:** Run `npm test`. Expected: pass.
- [ ] **Step 6:** Commit with the message `feat: storage paths and config`.

### Task 2: Repo identity and git facts

**Files:**
- Create: `skills/worklog/lib/repo.mjs`
- Test: `test/repo.test.mjs` (makes temporary git repos with `git init`, and skips if `git` is missing)

**Interfaces:**
- Produces:
  - `normalizePath(p: string): string` uses forward slashes, drops any trailing slash, and on win32 lower-cases the whole path, since Windows paths are case-insensitive.
  - `normalizeRemote(url: string): string|null`. Examples:
    - `git@github.com:Owner/Repo.git` and `https://github.com/Owner/Repo` both become `"github.com/owner/repo"`
    - `ssh://git@host:22/a/b.git` becomes `"host/a/b"`
    - anything unparseable returns `null`
  - `findRepoRoot(startPath: string): string|null` walks up looking for a `.git` directory or file (worktrees use a file). It works on a file path or a directory.
  - `repoInfo(root: string): {id, name, root, branch}`:
    - `id` is the normalised `origin` remote, or `normalizePath(root)` when there is no remote.
    - `name` is the last path part of the remote, or the root folder name.
    - `branch` is `""` when HEAD is detached or git fails.
  - `commitsBetween(root, startIso, endIso): {hash, subject}[]` runs `git log --since=<start> --until=<end> --format=%h%x09%s`. Errors return `[]`.
  - All git calls use `execFileSync("git", args, {cwd, timeout: 1500, stdio: ["ignore","pipe","ignore"]})`.

- [ ] **Step 1:** Write failing tests:
  - The `normalizeRemote` examples above.
  - `normalizePath("C:\\Users\\X\\Repo\\")` returns `"c:/users/x/repo"` on win32.
  - `findRepoRoot(<repo>/src/a.js)` returns `<repo>`, and a path outside any repo returns `null`.
  - `repoInfo` on a fresh repo with no remote and no commits: the `id` is the normalised root and `branch` is a string. Nothing throws.
  - `commitsBetween` returns the subject of a commit made inside the window, and `[]` when `PATH` has no git (pass `env: {PATH: ""}` through an optional parameter).
- [ ] **Step 2:** Run `npm test`. Expected: the new tests fail.
- [ ] **Step 3:** Implement `repo.mjs`.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5:** Commit with the message `feat: repo identity and git facts`.

### Task 3: Transcript parser

**Files:**
- Create: `skills/worklog/lib/transcript.mjs`, `test/fixtures/transcript.jsonl` (hand-written from the real format below)
- Test: `test/transcript.test.mjs`

**Interfaces:**
- Produces: `parseTranscript(path: string, {capturePrompts: boolean}): Promise<Parsed>`, where `Parsed` is:

```
{
  title: string,
  start: string,
  end: string,
  cwd: string,
  prompts: string[],
  editedFiles: string[],
  bashCommands: string[],
  prLinks: {number, url, repo}[]
}
```

The fields come from these transcript records:
- `title`: the last `{"type":"ai-title","aiTitle"}`, or `""`.
- `start` / `end`: the first and last `timestamp` seen (ISO strings).
- `cwd`: the first `cwd` seen.
- `prompts`: `type:"user"` records whose `origin.kind === "human"` and whose `message.content` is a string, or an array whose text parts are joined.
- `editedFiles`: `input.file_path` of assistant `tool_use` blocks named `Edit`, `Write`, `MultiEdit` or `NotebookEdit`, de-duplicated.
- `bashCommands`: `input.command` of `tool_use` blocks named `Bash` or `PowerShell`.
- `prLinks`: from `{"type":"pr-link","prNumber","prUrl","prRepository"}` records.

**Real record shapes to mirror in the fixture:**
- `{"type":"user","origin":{"kind":"human"},"message":{"content":"..."},"timestamp":"...","cwd":"..."}`
- `{"type":"user","message":{"content":[{"type":"tool_result",...}]}}`. This is not a prompt.
- `{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit","input":{"file_path":"..."}}]}}`
- `{"type":"ai-title","aiTitle":"..."}`
- `{"type":"pr-link","prNumber":6,"prUrl":"...","prRepository":"owner/repo"}`

- [ ] **Step 1:** Write the fixture. It must include:
  - two human prompts, one Korean and one multi-line
  - one prompt starting with `<system-reminder>`, which is skipped
  - a tool_result user record
  - Edit and Write tool uses
  - a Bash `gh pr create` command
  - a pr-link and an ai-title
  - a non-JSON line
  - a truncated last line
- [ ] **Step 2:** Write failing tests:
  - The parsed title, prompts (first lines only), editedFiles, bashCommands, prLinks, start and end match the fixture.
  - `capturePrompts:false` gives `prompts: []`.
  - A 300-character Korean prompt is capped to 200 characters, and capping never leaves a lone surrogate.
  - More than 30 prompts keeps the first 30.
  - A synthetic 50 MB transcript, generated into a temp file in the test, parses in under 2000 ms.
- [ ] **Step 3:** Run `npm test`. Expected: fail.
- [ ] **Step 4:** Implement it with `readline` over `fs.createReadStream`. Wrap `JSON.parse` in try/catch for each line.
- [ ] **Step 5:** Run `npm test`. Expected: pass.
- [ ] **Step 6:** Commit with the message `feat: streaming transcript parser`.

### Task 4: Raw records and the SessionEnd hook

**Files:**
- Create: `skills/worklog/lib/record.mjs`, `skills/worklog/lib/retention.mjs`, `skills/worklog/scripts/session-end.mjs`
- Test: `test/record.test.mjs`, `test/session-end.test.mjs`, `test/retention.test.mjs`

**Interfaces:**
- Consumes: Task 1 paths and config, Task 2 `findRepoRoot`, `repoInfo` and `commitsBetween`, Task 3 `parseTranscript`.
- Produces:
  - `reposTouched(parsed): string[]` returns repo roots from three sources, de-duplicated:
    - the root of `parsed.cwd`
    - the roots of `editedFiles`
    - the roots of `cd <path>` targets at the start of Bash commands. Handle `cd "a b"`, `cd a && …`, and relative paths resolved from `cwd`.
  - `milestones(commands: string[], prLinks): {kind, text, url?}[]`:
    - `kind` is one of `pr-create`, `pr-merge`, `push`, `publish` or `issue-create`.
    - Matched commands: `gh pr create`, `gh pr merge`, `git push`, `npm publish` and `gh issue create`.
    - Each pr-link becomes a `pr` milestone with a `url`.
  - `buildRecords(parsed, sessionId, cfg, nowIso): Record[]` returns one record per project. A record is `{v:1, sessionId, title, start, end, prompts, repos:[{id,name,root,branch,files,commits,milestones}]}`:
    - `files` are made relative to their repo root, using forward slashes.
    - Commands and pr-links are attributed to a repo through their `cd` target or the cwd repo. A pr-link's `repo` is matched against the repo `id` suffix.
  - `prune(root, now = new Date()): number` deletes files under `*/raw/.done/` whose mtime is older than 30 days and returns how many it deleted. Unorganised raw files are untouched.
  - `writeRecords(root, records, dateStr): string[]` writes `<root>/<project>/raw/<date>/<sessionId>.json` and returns the paths.
  - `session-end.mjs`:
    - Reads stdin JSON `{session_id, transcript_path, cwd}`.
    - If `findRepoRoot(cwd)` is null and no edited file is in a repo, it exits 0 without writing.
    - Otherwise it parses, builds, writes and calls `prune(root)`. Errors are appended to `errors.log`. It always exits 0.

- [ ] **Step 1:** Write failing tests:
  - **Two repos in two projects:**
    - Set up two temp git repos with config mapping A→`p1` and B→`p2`.
    - Use a parsed object whose files fall under both repos and whose commands `cd` into B and run `gh pr create`.
    - Expect two records, and each record has only its own repo's files.
    - The `pr-create` milestone is on B's record.
    - Both records share the `sessionId` and the prompts.
  - **No remote, no commits:** the record is still written.
  - **session-end end to end:**
    - Spawn `node scripts/session-end.mjs` with stdin pointing at the fixture transcript and a temp `CLAUDE_WORKLOG_DIR`.
    - The exit code is 0, and the expected JSON file exists.
  - **cwd outside any repo:** nothing is written and the exit code is 0.
  - **Missing transcript file:** the exit code is 0, and a line is appended to `errors.log`.
  - **`prune`:** it removes a 31-day-old `.done` file and keeps a 31-day-old unorganised file.
- [ ] **Step 2:** Run `npm test`. Expected: fail.
- [ ] **Step 3:** Implement `record.mjs`, `retention.mjs` and `session-end.mjs`.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5:** Commit with the message `feat: SessionEnd raw records and retention`.

### Task 5: SessionStart index

**Files:**
- Create: `skills/worklog/lib/index.mjs`, `skills/worklog/scripts/session-start.mjs`
- Test: `test/index.test.mjs`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces: `startText(root, cfg, repo: {id,name}): string`. The result is empty, or at most 12 lines:
  - **Header:** `[worklog] Recent work in project "<project>" (* = this repo):`
  - **Up to 6 lines from `<project>/index.md`.** Each line looks like `- <date> · <title> · <repo names>`, newest first. Append `*` after a repo name equal to `repo.name`.
  - **Unorganised raw records, newest first, up to `12 - used - 3` of them.** Format: `- (unorganised) <date> <HH:MM> · <title or first prompt, max 80 chars> · <repo names>`.
  - **"Open at end of day" bullets** from the newest `<date>.md`. Join up to 3 of them on one line: `Open at end of <date>: a; b; c`.
  - **The last line is exactly:** `If the user's request continues or resembles one of these tasks, read the matching section with the worklog skill before starting. Otherwise ignore this.`
- `session-start.mjs`:
  - Reads stdin `{cwd}` and resolves the repo.
  - If the text is non-empty, prints `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"<text>"}}`. Otherwise it prints nothing.
  - It always exits 0.

- [ ] **Step 1:** Write failing tests:
  - No history gives `""`.
  - An index with 10 lines plus 5 raw records gives at most 12 lines, marks the current repo with `*`, and puts the guidance sentence last.
  - Raw records alone (same day, nothing organised) are shown as `(unorganised)`.
  - Running the script outside a repo prints nothing.
- [ ] **Step 2:** Run `npm test`. Expected: fail.
- [ ] **Step 3:** Implement `index.mjs` and `session-start.mjs`.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5:** Commit with the message `feat: SessionStart index`.

### Task 6: Helper CLI

**Files:**
- Create: `skills/worklog/scripts/worklog.mjs`
- Test: `test/cli.test.mjs`

**Interfaces:**
- Produces:
  - `worklog.mjs` subcommands. Every one prints JSON to stdout and exits 0, or exits 1 on bad usage:
    - `where [--cwd <dir>]` prints `{root, project, repo}`.
    - `pending [--project <p>|--all]` prints `[{project, date, file}]`, oldest first.
    - `done <project> <file...>` moves the files into `raw/.done/<date>/`.
    - `assign <repoPathOrId> <project>` writes the config mapping. It does not move existing records.
    - `projects` prints `[{project, lastDate, repos:[names]}]`, ordered by `lastDate` descending.

- [ ] **Step 1:** Write failing tests:
  - `pending --all` lists the raw files.
  - `done` moves them, after which `pending` is empty.
  - `assign` then `where` reflects the new project.
  - An unknown subcommand exits 1.
- [ ] **Step 2:** Run `npm test`. Expected: fail.
- [ ] **Step 3:** Implement `worklog.mjs`.
- [ ] **Step 4:** Run `npm test`. Expected: pass.
- [ ] **Step 5:** Commit with the message `feat: helper CLI`.

### Task 7: Plugin wiring, skill and command

**Files:**
- Create:
  - `.claude-plugin/plugin.json`
  - `.claude-plugin/marketplace.json`
  - `hooks/hooks.json`
  - `skills/worklog/SKILL.md`
  - `commands/worklog.md`
- Test: `test/plugin.test.mjs`

**Interfaces:**
- `plugin.json`:
  - `name: "claude-worklog"`
  - `description` must say: *"Automatically records each Claude Code session (first line of your prompts, edited files, commits, PR commands) to local files under ~/.claude-worklog, and shows a short index of recent work for the current project at session start. Nothing leaves your machine."*
  - `license: "MIT"`, `author: {name:"seuthootDev"}`, `homepage` set to the GitHub URL, and `keywords` including worklog, work log, daily log, documentation and memory.
- `hooks.json` registers `SessionStart` and `SessionEnd`. Each is one command hook: `node "${CLAUDE_PLUGIN_ROOT}/skills/worklog/scripts/session-start.mjs"` (or `session-end.mjs`).
- `marketplace.json` has one plugin entry, `claude-worklog`, with `source: "./"`.
- `SKILL.md` front matter:
  - `name: worklog`
  - `description`: *"Read, organise and answer questions about the user's automatic Claude Code work log. Use when the session-start worklog index lists a task related to the current request, when the user asks what they did before, where they left off, what is left to do, or asks to write/organise today's log, or to group repos into a project."*
- The skill body is short and has these sections:
  1. **Where things are.** Run `node "<this skill's base directory>/scripts/worklog.mjs" where`.
  2. **Reading a relevant task.** Find it in `index.md`, then open only that date's file and read only the matching `##` section. If that date has pending raw records, organise first (section 3).
  3. **Organising.**
     - Run `pending`, read those JSON files, and group them into tasks. A task can span sessions and repos.
     - Write or merge `<project>/<date>.md` in the spec's format: `# <project> · <date>`, then `## <task>`, then `- **<repo>:** what was done (PR #, commits)`, then `- Decisions:` and `- Left to do:`.
     - End the file with `## Open at end of day`.
     - Prepend one line per task to `index.md` (`- <date> · <task title> · <repo names>`).
     - Run `done`.
     - Write in the language the user mostly used in those prompts.
  4. **"What's left / what did I do".** Use the current project by default. Use all projects when the user says so or Claude is outside a repo, via `projects`.
  5. **Regrouping.** Use `assign`.
  6. **Never** organise or read logs for an unrelated request. Never send log content anywhere.
- `commands/worklog.md`:
  - `description: Organise and show today's work log for this project.`
  - The body tells Claude to follow the worklog skill: organise pending records for the current project, then show today's log. An argument, if given, is a date or `all`.

- [ ] **Step 1:** Write failing tests:
  - `hooks.json` parses.
  - Every hook command matches `^node "\$\{CLAUDE_PLUGIN_ROOT\}/[^"$]+\.mjs"$` and points at an existing file.
  - `plugin.json` has `name`, `description` and `license`.
  - The SKILL.md front matter has `name` and `description`.
  - Every file in the repo is under 256 KiB.
- [ ] **Step 2:** Run `npm test`. Expected: fail.
- [ ] **Step 3:** Write the five files.
- [ ] **Step 4:** Run `npm test`. Expected: pass. If the CLI is available, also run `claude plugin validate .` and expect no errors.
- [ ] **Step 5:** Smoke test. Install the plugin locally (`/plugin marketplace add <local path>`, then install), run a short session in a test repo, and exit:
  - A raw record should appear under `~/.claude-worklog`.
  - A new session in the same repo should show the index.
  - Asking to organise should produce `<date>.md` and `index.md`.
- [ ] **Step 6:** Commit with the message `feat: plugin manifest, hooks, skill and /worklog`.

### Task 8: README, license, CI

**Files:**
- Create: `README.md`, `LICENSE` (MIT, 2026 seuthootDev), `.github/workflows/ci.yml`

- [ ] **Step 1:** Write `.github/workflows/ci.yml`:
  - Run `npm test` on `ubuntu-latest` and `windows-latest`, with Node 18, 20 and 22.
  - Set git `user.name` and `user.email` before the tests, because the tests make commits.
- [ ] **Step 2:** Write the README, in English. It should have at least 40 words and cover:
  - what it does, in one paragraph
  - install (`/plugin marketplace add seuthootDev/claude-worklog`, then `/plugin install claude-worklog@claude-worklog`)
  - what is recorded, where it is stored, and how to opt out of prompt capture (`"capturePrompts": false` in `~/.claude-worklog/config.json`)
  - how projects span repos ("put terminal-shields in the terminal-brand project")
  - `/worklog`
  - a privacy section saying nothing leaves the machine
  - a Contributing section in the owner's usual one line ("Contributions are always welcome…")
- [ ] **Step 3:** Run `npm test`. Expected: pass.
- [ ] **Step 4:** Commit with the message `docs: README, license and CI`.
- [ ] **Step 5:** Ask the owner before creating the public GitHub repo `seuthootDev/claude-worklog` and pushing. Creating it is outward-facing. After pushing, confirm CI is green on both operating systems.
