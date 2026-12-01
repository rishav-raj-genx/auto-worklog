import fs from "node:fs";
import path from "node:path";
import { slugProject } from "./paths.mjs";

const defaults = () => ({ version: 1, capturePrompts: true, projects: {} });
const configFile = (root) => path.join(root, "config.json");

export function loadConfig(root) {
  try {
    const parsed = JSON.parse(fs.readFileSync(configFile(root), "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return defaults();
    return { ...defaults(), ...parsed };
  } catch {
    return defaults();
  }
}

export function saveConfig(root, cfg) {
  fs.mkdirSync(root, { recursive: true });
  const file = configFile(root);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

// The mapping in config.json may be hand-edited, so it is slugged too.
export function projectFor(cfg, repoId, repoName) {
  const mapped = cfg.projects?.[repoId];
  return slugProject(typeof mapped === "string" && mapped.trim() ? mapped : repoName);
}
