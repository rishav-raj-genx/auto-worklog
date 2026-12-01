# Evals

These cases measure whether auto-worklog actually helps, by running each one twice: once
with the plugin loaded and once without it (`claude plugin eval` adds the no-plugin arm
automatically).

Every case starts from the same world, built by its `scaffold.sh`:

- **The workspace** is a small `shop-api` git repo (origin `github.com/acme/shop-api`). Its only commit is
  "refund: change rounding". It does not say why the rounding changed or what is still open.
- **The run's home folder** holds a seeded `~/.claude-worklog`:
  - yesterday's organised log for project `shop`, with the reason for the change (finance
    reconciliation) and two open items (a test for negative amounts, and asking finance about backfilling
    the October refunds);
  - an older day's log;
  - `index.md`.

| Case | What it asks | What it shows |
|---|---|---|
| `resume-yesterday` | "What was left to do yesterday?" | Recall of open items, and how many tool calls it took |
| `why-decision` | "Why did I switch to banker's rounding?" | Recall of a recorded decision the code can't explain |
| `unrelated-task` | "Add a Running tests section to the README" | No harm: the log isn't read and the skill isn't used for unrelated work |

## Running

From the repository root (the scaffold scripts only run with `--scaffold`):

```sh
claude plugin eval . --scaffold --trust-plugin --allow-tools Edit Write
```

`--allow-tools Edit Write` is needed for `unrelated-task`, which edits README.md. File-editing tools must be granted on the command line even when a case lists them.

- **A quick single pass:** add `--runs 1`.
- **One case only:** add `--case resume-yesterday`.
- **Cost:** each run is a real Claude session, and each case runs 3 times per arm by default. Add `--max-cost-usd <n>` to cap it.

The report shows a WITH and a W/OUT score per case and the difference. The `used-worklog-skill` grader is
an indicator only. It isn't scored.
