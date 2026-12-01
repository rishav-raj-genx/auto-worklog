import os from "node:os";
import path from "node:path";

export function worklogRoot(env = process.env) {
  return env.CLAUDE_WORKLOG_DIR || path.join(os.homedir(), ".claude-worklog");
}

export function localDate(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const projectDir = (root, project) => path.join(root, project);
export const rawDir = (root, project, date) => path.join(root, project, "raw", date);
export const doneDir = (root, project) => path.join(root, project, "raw", ".done");

export function slugProject(name) {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "default";
}
