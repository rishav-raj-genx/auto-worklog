# claude-worklog: design

Date: 2026-11-30
Owner: seuthootDev
Status: draft for approval

## Intent and the why

A Claude Code plugin that **documents your work automatically** and brings it back the next day **only when it's relevant**.

The owner already works this way by hand. Each day they write a work log in Notion, organised per project. The next morning they read the log to see what's left and plan the day. The plugin does both halves for anyone using Claude Code:

1. **Write without being asked.** Every Claude Code session leaves a record behind. The day's records are then organised into one document per project, grouped by task and by repo.
2. **Recall only when it fits.** When a new session starts, Claude gets a few lines that list recent tasks for this project. It opens the full log only if today's request continues or resembles one of them. If today's work is unrelated, it reads nothing more.

It has to suit people who keep tidy logs and people who just jump between things. The structure is imposed by the plugin, not by the user's habits.

The wider goal is visibility: a useful, searchable Claude Code plugin by an individual developer, listed in the Anthropic plugin directory and found through the community skill indexes without active promotion (see "Distribution").

## Goals

- A record of every Claude Code session is written automatically, with no command needed.
- **One organised document per project per day.** It is grouped by task, and within each task it says which repos were touched and what was done in each.
- A project can span several repos. The repo → project mapping is set once and remembered.
- At session start, a short index of recent tasks for the current project is shown, a few lines at most. Claude reads the full entries only when the request is related.
- Things can also be done on request: "write today's log", "what did I do yesterday", "what's left on <project>", "move this repo to project X".
- Everything stays on the user's machine.

## Non-goals (v1)

- Notion or any other cloud sync. Possibly later, as an optional export.
- Team or shared logs.
- Time tracking or billable hours.
- Editing or summarising work done outside Claude Code (manual commits are only picked up as git facts, see below).

## Anti-goals (would make it a failure even if it works)

- Loading full logs into every session. Context bloat defeats the point.
- Forcing Claude to act on old logs when today's task is unrelated.
- Sending anything off the machine, or hidden telemetry.
- Reading every prompt as it is typed. A `UserPromptSubmit`, `PreToolUse` or `PostToolUse` hook without a relevance gate fails directory review and isn't needed.
- A setup ceremony. It must work right after install with zero configuration.

## Constraints

- **Distribution target:** the Anthropic plugin directory (claude.ai/directory/manage) plus community indexes that crawl GitHub for `SKILL.md` and `.claude-plugin`. The directory review means:
  - Hook commands use full paths under `${CLAUDE_PLUGIN_ROOT}`, with no inline programs (`node -e`, `python -c`).
  - No network calls, and no binaries.
  - A README of at least 40 words, a LICENSE, and a `description` in every skill.
  - The plugin description must say plainly that it reads the session transcript and writes local files.
  - Files must be under 256 KiB each.
- **Platforms:** Windows, macOS and Linux. The owner develops on Windows, and their other Claude Code tools (claude-gh-guard, claude-tab-label) already handle Windows paths.
- **Runtime:** Node ≥ 18, zero runtime dependencies. This matches the owner's other tools.
- **Submission account:** the owner's Max plan is a company account, so they will submit from a personal paid account later. Nothing in the build depends on this.

## Approaches considered

How does Claude know when yesterday's log is relevant?

- **A. Skill only.** The skill description tells Claude to check the log index when work continues or resembles earlier work. It has no hooks, so review is easiest. But if Claude doesn't think of the skill, the log is never read.
- **B. SessionStart index plus skill (chosen).** A `SessionStart` hook prints a short index (task titles, dates, repos) for the project of the current repo. Claude decides from that whether to open the full entry, using the skill. The cost is a few lines of context per session. The hook is scoped to git repos and reads only local log files, so it's low risk for review.
- **C. Prompt-matching hook.** A `UserPromptSubmit` hook matches every prompt against the logs. Rejected: it reads every prompt, which counts as a broad-scope hook and fails review.

How are records written?

- **On request only.** Clean, but it relies on remembering to ask. Rejected because the owner wants automatic documentation.
- **Automatic at session end, organised later (chosen).** A `SessionEnd` hook appends a raw record. Organising is done by Claude, since a hook can't call the model. It runs either on request, or the first time a session starts while unorganised records exist.

## How it works

### Storage (all local)

```
~/.claude-worklog/                      (override with CLAUDE_WORKLOG_DIR)
├─ config.json                          repo → project mapping, settings
├─ <project>/
│  ├─ index.md                          one line per task: date · title · repos (newest first)
│  ├─ 2026-11-30.md                     organised log for that day
│  └─ raw/2026-11-30/<session-id>.json  raw session records, not yet organised
```

- **Repo identity:** the normalised `origin` remote URL, falling back to the repo root path when there is no remote. It is not the folder name, so moving or re-cloning a repo keeps its project.
- **Default project for an unknown repo:** the repo name. The user can merge repos into a project later ("put terminal-shields in the terminal-brand project"), and that is remembered in `config.json`.
- **Outside a git repo:** nothing is recorded and no index is shown.

### SessionEnd hook: write the raw record

This step is mechanical and uses no model. For the session that just ended, the hook reads the transcript at `transcript_path` from the hook input and runs local `git` commands. It writes one JSON record with:

- Date, start and end time, session id, working directory, repo identity, project, and branch.
- **The user's prompts in order**, first line of each and capped (for example 200 characters each, 30 prompts). They are the best hint at what the tasks were.
- Files edited or written by tools (`Edit` / `Write`), as repo-relative paths.
- Commits made during the session: local `git log` between session start and end, with hash and subject.
- Commands that look like milestones, from the `Bash` tool calls: `gh pr create`, `gh pr merge`, `git push`, `npm publish` and `gh issue create`, plus their URL output when it's in the transcript.
- Repos touched besides the cwd: other repo roots seen in edited file paths or `cd` targets. This covers one session spanning several repos.

**A session that touches repos in different projects** is split by repo (builder's call, confirmed in review). Each project gets a raw record with only its own repos' files, commits and commands. It also gets the session's prompts, so the task can still be understood, and a shared session id, so the pieces can be linked. Each project's log describes only the work in its own repos.

The hook must finish quickly (under about 2 seconds), never block the user, and never fail loudly. Errors go to a local `errors.log`.

### Organising: from raw records to the daily log

Organising is done by Claude, following the skill. For one project and one day:

- Read the raw records.
- Group them into **tasks**. A task is a coherent piece of work, and it may span several sessions and repos.
- Write `<date>.md` with this shape:

```markdown
# terminal-brand · 2026-11-30

## Contributors card (insight)
- **github-readme-insight-terminal-ascii:** added `contributors` card; README uses it (PR #30, merged)
- Decisions: one design for all themes; top 30 people; avatars shrink with count
- Left to do: none

## Shields parity batch
- **terminal-shields:** 61 badges in one PR (#122, merged); GITHUB_TOKEN set on Vercel
- Left to do: 12 contributor PRs waiting to move into src/badges/

## Open at end of day
- insight #28 waiting on the contributor
```

- Update `index.md` with one line per task.
- Move the organised raw records to `raw/.done/`, so they aren't organised twice.

When it runs: **only when needed** (decided with the owner on 2026-12-01). Recording is automatic, organising is lazy.

- **On request:** "write today's log", "organise my log", or `/worklog`.
- **On relevance:** today's request relates to a task in the index, so Claude has to read that day's log anyway. If that day still has unorganised records, Claude organises them first, then reads the matching section.
- **Never** before an unrelated request. Unorganised records never block or delay the user's first task. This keeps the anti-goal intact.
- **Retention:** unorganised raw records are **never deleted automatically**. Only organised records in `raw/.done/` are deleted after 30 days.

### SessionStart hook: show the index

The hook only reads files. It prints at most about 12 lines for the current repo's project:

- The last 5 to 7 task lines from `index.md`, with date, title and repos. Tasks that touched the current repo are marked.
- **Unorganised sessions too**, so same-day work shows up before anything is organised. Each is one line built mechanically from its raw record: the date, the first user prompt (trimmed), and the repos. They are labelled as unorganised.
- "Open at end of day" items from the most recent organised log.
- One line of guidance: *"If the user's request continues or resembles one of these tasks, read the matching section of the log (worklog skill). Otherwise ignore this."*

If there's nothing to show (a new repo or no history), it prints nothing.

### The skill (`skills/worklog/SKILL.md`)

The skill description is written so Claude loads it when:

- The SessionStart index is present and the request relates to a listed task.
- The user asks about past or remaining work ("what did I do yesterday", "where was I", "what's left").
- The user asks to write or organise the log, or to change the repo → project mapping.

It covers:

- How to read only the matching section of a day's log, not every file.
- How to organise raw records into the daily log, with the format above.
- How to answer "what's left / what should I do today" from the latest "Open at end of day" and "Left to do" items.
- How to edit `config.json` for project grouping.

Log language: Claude writes the organised log in the language the user mostly used in those sessions.

### Commands

`/worklog` organises today's (or a given day's) records and shows the log. Anything else is done through plain requests handled by the skill. More slash commands only if they turn out to be needed.

**Scope of requests** (builder's call, confirmed in review):

- `/worklog`, "what did I do yesterday" and "what's left" default to the **current repo's project**.
- They cover **all projects** when the user says so ("everything", "all projects") or when Claude Code runs outside any git repo. Claude then scans each project folder's `index.md` and latest log, listing projects with activity first.
- Outside a git repo, the SessionStart hook still prints nothing. Cross-project views only happen on request.

## Privacy and disclosure

- Everything is stored under `~/.claude-worklog` on the user's machine. Nothing is sent anywhere, and there are no network calls.
- Raw records include the first line of each user prompt, capped. The plugin description and README say so plainly.
- An opt-out setting disables prompt capture (`"capturePrompts": false`). The record then keeps only files, commits and commands.
- Organised raw records (`raw/.done/`) are deleted after 30 days. Unorganised records and organised logs are kept until the user deletes them.

## Distribution

- **GitHub repo:** `seuthootDev/claude-worklog`. It contains `.claude-plugin/marketplace.json`, so users can run `/plugin marketplace add seuthootDev/claude-worklog` and then `/plugin install claude-worklog@...`.
- **Directory:** submitted to the Anthropic plugin directory from a personal paid account once v1 is stable.
- **Listing:** Awesome-claude-code (category Memory & Context Persistence) through the owner's web-form submission, one item at a time. claude-tab-label is already queued for 12-11.
- **Name and description** are chosen for search: "work log", "worklog", "daily log", "auto documentation", "Claude Code".

## Decided

- Approach B: a SessionStart index plus the skill. Not skill-only, and no prompt hook.
- Writing is automatic: a SessionEnd raw record. Organising is lazy: Claude does it on request, or when a relevant task's log has to be read. Unrelated work is never delayed (2026-12-01).
- The SessionStart index includes unorganised sessions, built mechanically from the first prompt.
- One document per project per day, grouped by task, then by repo. A project can span repos.
- Local markdown storage. Notion is out of scope for v1.

## Left to the builder

- The exact transcript parsing (JSONL fields), and how to tell real user prompts from tool results and system messages.
- The normalisation rules for repo identity, and the format of `config.json`.
- The precise index line format and limits, within the roughly 12-line budget.
- Test strategy. The owner's other plugins use `node --test` with TypeScript sources built by esbuild, and the same setup is fine here.
- Wording of the skill, the README and the plugin description, within the constraints above.
