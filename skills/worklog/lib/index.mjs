import fs from "node:fs";
import path from "node:path";
import { projectFor } from "./config.mjs";
import { projectDir } from "./paths.mjs";

const MAX_LINES = 12;
const one = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const MAX_INDEX = 6;
const MAX_OPEN = 3;
const MAX_RAW = 12; // unorganised records parsed at most
const MAX_RAW_DAYS = 14; // newest raw date folders scanned at most
const MAX_LINE_CHARS = 200; // code points per printed line
const cap = (s) => Array.from(s).slice(0, MAX_LINE_CHARS).join("");
export const GUIDANCE =
  "If the user's request continues or resembles one of these tasks, read the matching section with the worklog skill before starting. Otherwise ignore this.";

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function listDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function indexLines(dir, repoName) {
  const text = readText(path.join(dir, "index.md"));
  if (text === null) return [];
  return text
    .split(/\r?\n/)
    .filter((l) => l.startsWith("- "))
    .slice(0, MAX_INDEX)
    .map((line) => {
      line = one(line);
      const parts = line.split(" · ");
      if (parts.length < 2) return line;
      const last = parts.length - 1;
      parts[last] = parts[last]
        .split(",")
        .map((n) => (n.trim() === repoName ? `${n.trim()}*` : n.trim()))
        .join(", ");
      return parts.join(" · ");
    });
}

function hhmm(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

function mtimeOf(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

// Newest unorganised records, at most `limit`. Visits date folders newest first,
// at most MAX_RAW_DAYS of them, and stops once `limit` records are collected.
function unorganised(dir, limit) {
  const rawRoot = path.join(dir, "raw");
  const days = listDir(rawRoot)
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort()
    .reverse()
    .slice(0, MAX_RAW_DAYS);
  const found = [];
  for (const day of days) {
    if (found.length >= limit) break;
    const files = listDir(path.join(rawRoot, day))
      .filter((f) => f.isFile() && f.name.endsWith(".json"))
      .map((f) => {
        const file = path.join(rawRoot, day, f.name);
        return { file, mtime: mtimeOf(file) };
      })
      .sort((a, b) => b.mtime - a.mtime);
    for (const { file, mtime } of files) {
      if (found.length >= limit) break;
      let rec;
      try {
        rec = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {
        continue;
      }
      if (!rec || typeof rec !== "object") continue;
      const stamp = rec.end || rec.start || null;
      const t = stamp ? new Date(stamp).getTime() : NaN;
      found.push({ rec, date: day, stamp, sort: Number.isNaN(t) ? mtime : t });
    }
  }
  return found.sort((a, b) => b.sort - a.sort);
}

function rawLine({ rec, date, stamp }) {
  const title = one(rec.title || (Array.isArray(rec.prompts) ? rec.prompts[0] : "") || "(no title)");
  const short = Array.from(title).slice(0, 80).join("");
  const repos = Array.isArray(rec.repos) ? rec.repos : [];
  const names = repos.map((r) => one(r?.name)).filter(Boolean).join(", ");
  const time = stamp ? hhmm(stamp) : null;
  return `- (unorganised) ${one(date)}${time ? ` ${time}` : ""} · ${short} · ${names}`;
}

function openLine(dir) {
  const days = listDir(dir)
    .filter((e) => e.isFile() && /^\d{4}-\d{2}-\d{2}\.md$/.test(e.name))
    .map((e) => e.name)
    .sort();
  const newest = days[days.length - 1];
  if (!newest) return null;
  const text = readText(path.join(dir, newest));
  if (text === null) return null;
  const items = [];
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      inside = line.trimEnd() === "## Open at end of day";
      continue;
    }
    if (inside && line.startsWith("- ")) items.push(line.slice(2).trim());
  }
  const picked = items.map(one).filter(Boolean).slice(0, MAX_OPEN).map(cap);
  if (!picked.length) return null;
  return `Open at end of ${newest.slice(0, -3)}: ${picked.join("; ")}`;
}

// Drops any guidance line, keeps at most 11 content lines of at most 200 code points
// each, guidance is always last.
export function clampLines(lines) {
  return lines
    .filter((l) => l !== GUIDANCE)
    .slice(0, MAX_LINES - 1)
    .map(cap)
    .concat(GUIDANCE)
    .join("\n");
}

export function startText(root, cfg, repo) {
  const project = projectFor(cfg, repo.id, repo.name);
  const dir = projectDir(root, project);
  const idx = indexLines(dir, repo.name);
  const raws = unorganised(dir, MAX_RAW);
  const open = openLine(dir);
  if (!idx.length && !raws.length && !open) return "";

  // The folder path lets Claude open <date>.md with a plain file read, without running the helper.
  const lines = [
    `[worklog] Recent work in project "${one(project)}" (* = this repo):`,
    `Log folder: ${one(dir.replace(/\\/g, "/"))} (details for a task are in <date>.md there)`,
    ...idx
  ];
  const room = Math.max(0, MAX_LINES - lines.length - 3);
  for (const r of raws.slice(0, room)) lines.push(rawLine(r));
  if (open) lines.push(open);
  return clampLines(lines);
}
