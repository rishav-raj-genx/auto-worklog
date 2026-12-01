---
name: worklog
description: "Read, organise and answer questions about the user's automatic Claude Code work log. Use when the session-start worklog index lists a task related to the current request, when the user asks what they did before, where they left off, what is left to do, or asks to write/organise today's log, or to group repos into a project."
---

# Work log

Hooks record every session automatically as raw JSON. You turn those records into one readable log per project per day, and you read that log back only when it helps the current request.

Run the helper as `node "<skill-dir>/scripts/worklog.mjs" <cmd>`. `<skill-dir>` is the path Claude Code showed when this skill loaded ("Base directory for this skill: …"). Every command prints JSON; `{"error": …}` means it failed.

## 1. Where things are

The session-start index names the project's folder on its `Log folder:` line. Use that path directly with your file-reading tools; reading the log needs no helper command. Only when there is no index (for example outside a git repo, or for another project) run `where`: it returns `{root, project, repo}`, and `project` is null outside a git repo.

- `<root>/<project>/index.md`: one line per task, newest first.
- `<root>/<project>/<YYYY-MM-DD>.md`: the organised log for that day.
- `<root>/<project>/raw/<YYYY-MM-DD>/*.json`: raw session records not yet organised.

## 2. Reading a relevant task

1. Find the task's line in the session-start index (or in `index.md`) and take its date.
2. If it is an organised task, read `<Log folder>/<date>.md` with your file-reading tool and use only the `## <task title>` section that matches. Do not read other days or other sections. This is the common case and needs no helper command.
3. If it is an `(unorganised)` line, that day has no log yet. Read its raw records in `<Log folder>/raw/<date>/` directly to answer. If you can run the helper, organise that day first (section 3, that date only) so the next read is a log.

## 3. Organising

1. Run `pending --project <project>` (or `pending --all`). Keep only the entries whose `date` is the day you need: the task's date, the `/worklog` date, or today. Cover every pending date only when the user explicitly asks to organise everything. Read those JSON files. Each holds `title`, `prompts`, and per repo `files`, `commits` and `milestones` (PR, push, publish).
2. Group that day's records into tasks. A task is one coherent piece of work; it can span several sessions and repos. Give it a short title with no ` · ` in it.
3. Write `<root>/<project>/<date>.md` in exactly this format:

```markdown
# shop · 2026-11-30

## Checkout retry on payment timeout
- **shop-api:** retry with backoff on gateway timeouts (PR #42, merged; commits a1b2c3d, e4f5a6b)
- **shop-web:** spinner while retrying (commit 9c8d7e6)
- Decisions: three retries at most; no retry on card declines
- Left to do: alert when all retries fail

## Open at end of day
- PR #43 waiting for review
```

   - One `## <task title>` section per task, then a `- **<repo>:**` line for each repo touched, saying what was done (PR numbers, short commit hashes).
   - `- Decisions:` only when there were any. `- Left to do:` always (`none` when finished).
   - `## Open at end of day` is always the last section: one `- ` bullet per open item, no bullets if nothing is open.
   - If `<date>.md` already exists, merge: read it, add new task sections (or extend a section for the same task) above `## Open at end of day`, and update that section. Never drop what is already there.
4. Add one line per **new** task to `<root>/<project>/index.md`, keeping newest dates at the top. Repo names are comma-separated:

```markdown
- 2026-11-30 · Checkout retry on payment timeout · shop-api, shop-web
```

   Do not add a line that is already there for the same date and title.
5. Only after the log and the index are written, run `done <project> <file...>` with the raw files you organised.

Write the log in the language the user mostly used in those prompts. Organise only from the records; do not invent work.

## 4. "What did I do / what's left"

- Default to the current project from `where`. First organise pending records for only the days the question needs (for example yesterday, or the newest day for "what's left"), then answer from `index.md`, the `Left to do` lines and the newest `## Open at end of day`.
- Cover all projects when the user asks for everything or `where` returns no project: run `projects` (most recent first) and read each one's `index.md` top lines and newest log.

## 5. Regrouping repos into a project

When the user says "put repo X in project Y", run `assign <repo path or id> <project>`. It changes where future records go; existing logs stay in the old project folder.

## 6. Never

- Never organise or read the log for a request that is neither about the work log nor related to a listed task. Ignore the index and do the request.
- Never send log content anywhere: no web requests, issues, PRs, commits or messages carrying it. It stays in local files and this conversation.
