import fs from "node:fs";
import path from "node:path";
import { worklogRoot, slugProject } from "../lib/paths.mjs";
import { loadConfig, saveConfig, projectFor } from "../lib/config.mjs";
import { findRepoRoot, repoInfo, normalizePath } from "../lib/repo.mjs";

class Usage extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function listDir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function flags(args, spec) {
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--")) {
      out._.push(a);
      continue;
    }
    const kind = spec[a.slice(2)];
    if (!kind) throw new Usage(`unknown option ${a}`);
    if (kind === "value") {
      if (i + 1 >= args.length) throw new Usage(`${a} needs a value`);
      out[a.slice(2)] = args[++i];
    } else {
      out[a.slice(2)] = true;
    }
  }
  return out;
}

function repoAt(dir) {
  const top = findRepoRoot(dir);
  return top ? repoInfo(top) : null;
}

function where(root, args) {
  const f = flags(args, { cwd: "value" });
  const repo = repoAt(f.cwd ?? process.cwd());
  const project = repo ? projectFor(loadConfig(root), repo.id, repo.name) : null;
  return {
    root,
    project,
    repo: repo ? { id: repo.id, name: repo.name, root: repo.root } : null,
  };
}

function pending(root, args) {
  const f = flags(args, { project: "value", all: "bool" });
  let projects;
  if (f.all) {
    projects = listDir(root).filter((e) => e.isDirectory()).map((e) => e.name);
  } else if (f.project) {
    projects = [f.project];
  } else {
    const repo = repoAt(process.cwd());
    if (!repo) throw new Usage("not in a git repo: pass --project <name> or --all");
    projects = [projectFor(loadConfig(root), repo.id, repo.name)];
  }
  const found = [];
  for (const project of projects) {
    const rawRoot = path.join(root, project, "raw");
    for (const day of listDir(rawRoot)) {
      if (!day.isDirectory() || !DATE.test(day.name)) continue;
      for (const e of listDir(path.join(rawRoot, day.name))) {
        if (!e.isFile() || !e.name.endsWith(".json")) continue;
        const file = path.join(rawRoot, day.name, e.name).split(path.sep).join("/");
        found.push({ project, date: day.name, file });
      }
    }
  }
  return found.sort(
    (a, b) =>
      a.date.localeCompare(b.date) || a.project.localeCompare(b.project) || a.file.localeCompare(b.file),
  );
}

function done(root, args) {
  const [project, ...files] = args;
  if (!project || !files.length) throw new Usage("usage: done <project> <file...>");
  if (project !== slugProject(project) || project.startsWith(".")) throw new Usage("bad project name");
  const rawRoot = path.resolve(root, project, "raw");
  const prefix = normalizePath(rawRoot) + "/";
  const plan = files.map((f) => {
    // Accept either slash style on every platform; record paths never contain a backslash.
    const abs = path.resolve(f.split("\\").join("/"));
    const norm = normalizePath(abs);
    const rel = norm.startsWith(prefix) ? norm.slice(prefix.length).split("/") : null;
    if (!rel || rel.length !== 2 || !DATE.test(rel[0])) {
      throw new Usage(`not a raw record of project ${project}: ${f}`);
    }
    if (!fs.statSync(abs, { throwIfNoEntry: false })?.isFile()) throw new Usage(`no such file: ${f}`);
    return { abs, date: path.basename(path.dirname(abs)) };
  });
  for (const { abs, date } of plan) {
    const dest = path.join(rawRoot, ".done", date);
    fs.mkdirSync(dest, { recursive: true });
    fs.renameSync(abs, path.join(dest, path.basename(abs)));
  }
  return { moved: plan.length };
}

function assign(root, args) {
  if (args.length !== 2) throw new Usage("usage: assign <repoPathOrId> <project>");
  const [target, project] = args;
  let repoId = target;
  if (fs.existsSync(target)) {
    const top = findRepoRoot(target);
    if (!top) throw new Usage(`not inside a git repo: ${target}`);
    repoId = repoInfo(top).id;
  }
  const slug = slugProject(project);
  const cfg = loadConfig(root);
  cfg.projects = { ...cfg.projects, [repoId]: slug };
  saveConfig(root, cfg);
  return { repoId, project: slug };
}

function projects(root) {
  const out = [];
  for (const e of listDir(root)) {
    if (!e.isDirectory()) continue;
    const dir = path.join(root, e.name);
    const dates = [];
    const repos = new Set();
    const addRecords = (base, dated) => {
      for (const day of listDir(base)) {
        if (!day.isDirectory() || !DATE.test(day.name)) continue;
        if (dated) dates.push(day.name);
        for (const f of listDir(path.join(base, day.name))) {
          if (!f.isFile() || !f.name.endsWith(".json")) continue;
          const rec = readJson(path.join(base, day.name, f.name));
          for (const r of Array.isArray(rec?.repos) ? rec.repos : []) {
            if (typeof r?.name === "string" && r.name.trim()) repos.add(r.name.trim());
          }
        }
      }
    };
    addRecords(path.join(dir, "raw"), true);
    addRecords(path.join(dir, "raw", ".done"), false);
    for (const f of listDir(dir)) {
      const m = f.isFile() && /^(\d{4}-\d{2}-\d{2})\.md$/.exec(f.name);
      if (m) dates.push(m[1]);
    }
    try {
      const text = fs.readFileSync(path.join(dir, "index.md"), "utf8");
      for (const line of text.split(/\r?\n/)) {
        if (!line.startsWith("- ")) continue;
        const parts = line.split(" · ");
        if (parts.length < 2) continue;
        for (const n of parts[parts.length - 1].split(",")) {
          if (n.trim()) repos.add(n.trim());
        }
      }
    } catch {}
    if (!dates.length && !repos.size) continue;
    dates.sort();
    out.push({ project: e.name, lastDate: dates[dates.length - 1] ?? null, repos: [...repos].sort() });
  }
  return out.sort(
    (a, b) => (b.lastDate ?? "").localeCompare(a.lastDate ?? "") || a.project.localeCompare(b.project),
  );
}

const commands = { where, pending, done, assign, projects };

function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || !Object.hasOwn(commands, cmd)) {
    throw new Usage(`unknown subcommand ${cmd ?? "(none)"}; use one of: ${Object.keys(commands).join(", ")}`);
  }
  return commands[cmd](worklogRoot(), rest);
}

try {
  process.stdout.write(JSON.stringify(main(process.argv.slice(2))) + "\n");
} catch (err) {
  process.stdout.write(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) + "\n");
  process.exitCode = 1;
}
