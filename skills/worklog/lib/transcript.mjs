import fs from "node:fs";
import readline from "node:readline";

const MAX_PROMPTS = 30;
const MAX_PROMPT_CHARS = 200;
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
const SKIP_PREFIXES = ["<pasted_content", "<system-reminder>", "<command-"];

function promptText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part && part.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n");
  }
  return "";
}

// First non-empty line, capped by code points; "" when the prompt should be skipped.
function summarisePrompt(content) {
  const line = promptText(content)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== "");
  if (!line) return "";
  if (SKIP_PREFIXES.some((p) => line.startsWith(p))) return "";
  const chars = Array.from(line);
  return chars.length > MAX_PROMPT_CHARS ? chars.slice(0, MAX_PROMPT_CHARS).join("") : line;
}

export async function parseTranscript(path, { capturePrompts = true } = {}) {
  const out = {
    title: "",
    start: "",
    end: "",
    cwd: "",
    prompts: [],
    editedFiles: [],
    bashCommands: [],
    prLinks: [],
  };
  const edited = new Set();

  const stream = fs.createReadStream(path, { encoding: "utf8" });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      if (!line) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      if (!rec || typeof rec !== "object") continue;

      if (typeof rec.timestamp === "string") {
        if (!out.start) out.start = rec.timestamp;
        out.end = rec.timestamp;
      }
      if (!out.cwd && typeof rec.cwd === "string") out.cwd = rec.cwd;

      switch (rec.type) {
        case "ai-title":
          if (typeof rec.aiTitle === "string") out.title = rec.aiTitle;
          break;
        case "pr-link":
          out.prLinks.push({ number: rec.prNumber, url: rec.prUrl, repo: rec.prRepository });
          break;
        case "user":
          if (capturePrompts && rec.origin?.kind === "human" && out.prompts.length < MAX_PROMPTS) {
            const p = summarisePrompt(rec.message?.content);
            if (p) out.prompts.push(p);
          }
          break;
        case "assistant": {
          const content = rec.message?.content;
          if (!Array.isArray(content)) break;
          for (const block of content) {
            if (!block || block.type !== "tool_use") continue;
            const input = block.input;
            if (EDIT_TOOLS.has(block.name) && typeof input?.file_path === "string") {
              edited.add(input.file_path);
            } else if (SHELL_TOOLS.has(block.name) && typeof input?.command === "string") {
              out.bashCommands.push(input.command);
            }
          }
          break;
        }
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }
  out.editedFiles = [...edited];
  return out;
}
