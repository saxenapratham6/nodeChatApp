import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { resolveInside } from "../workspace.js";

const MAX_OUTPUT = 20_000;
const clip = (s) =>
  s.length > MAX_OUTPUT ? s.slice(0, MAX_OUTPUT) + `\n... (${s.length - MAX_OUTPUT} more characters cut)` : s;

const IGNORED = new Set(["node_modules", ".git", ".relay"]);

async function walk(dir, root, depth, out) {
  if (depth < 0 || out.length > 500) return;
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (IGNORED.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full);
    out.push(entry.isDirectory() ? rel + "/" : rel);
    if (entry.isDirectory()) await walk(full, root, depth - 1, out);
  }
}

export const listFiles = {
  name: "list_files",
  description:
    "List files and folders in the workspace, recursively. Use this first to see what the project contains.",
  permission: "read",
  input_schema: {
    type: "object",
    properties: {
      path: { type: "string", description: "Folder relative to the workspace root. Defaults to the root." },
      depth: { type: "integer", description: "How many levels to descend. Defaults to 3." },
    },
    additionalProperties: false,
  },
  async run({ path: p = ".", depth = 3 }, { root }) {
    const start = resolveInside(root, p);
    const out = [];
    await walk(start, root, depth, out);
    return out.sort().join("\n") || "(empty)";
  },
};

export const readFile = {
  name: "read_file",
  description: "Read a text file from the workspace. Returns the contents with line numbers.",
  permission: "read",
  input_schema: {
    type: "object",
    properties: { path: { type: "string", description: "File path relative to the workspace root." } },
    required: ["path"],
    additionalProperties: false,
  },
  async run({ path: p }, { root }) {
    const text = await fs.readFile(resolveInside(root, p), "utf8");
    return clip(
      text
        .split("\n")
        .map((line, i) => `${String(i + 1).padStart(4)}  ${line}`)
        .join("\n"),
    );
  },
};

export const searchText = {
  name: "search_text",
  description: "Search every text file in the workspace for a plain string. Returns file:line matches.",
  permission: "read",
  input_schema: {
    type: "object",
    properties: { query: { type: "string", description: "Text to look for (case sensitive)." } },
    required: ["query"],
    additionalProperties: false,
  },
  async run({ query }, { root }) {
    const files = [];
    await walk(root, root, 8, files);
    const hits = [];
    for (const rel of files.filter((f) => !f.endsWith("/"))) {
      let text;
      try {
        text = await fs.readFile(path.join(root, rel), "utf8");
      } catch {
        continue;
      }
      text.split("\n").forEach((line, i) => {
        if (line.includes(query)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    return clip(hits.join("\n") || "No matches.");
  },
};

export const writeFile = {
  name: "write_file",
  description: "Create or overwrite a file in the workspace with the given contents.",
  permission: "write",
  input_schema: {
    type: "object",
    properties: {
      path: { type: "string" },
      contents: { type: "string" },
    },
    required: ["path", "contents"],
    additionalProperties: false,
  },
  async run({ path: p, contents }, { root }) {
    const target = resolveInside(root, p);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, contents);
    return `Wrote ${contents.length} characters to ${p}.`;
  },
};

export const editFile = {
  name: "edit_file",
  description:
    "Replace one exact occurrence of old_text with new_text in a file. old_text must appear exactly once; include surrounding lines to make it unique.",
  permission: "write",
  input_schema: {
    type: "object",
    properties: {
      path: { type: "string" },
      old_text: { type: "string" },
      new_text: { type: "string" },
    },
    required: ["path", "old_text", "new_text"],
    additionalProperties: false,
  },
  async run({ path: p, old_text, new_text }, { root }) {
    const target = resolveInside(root, p);
    const text = await fs.readFile(target, "utf8");
    const count = text.split(old_text).length - 1;
    if (count !== 1) throw new Error(`old_text appears ${count} times in ${p}; it must appear exactly once`);
    await fs.writeFile(
      target,
      text.replace(old_text, () => new_text),
    );
    const diff = [...old_text.split("\n").map((l) => `- ${l}`), ...new_text.split("\n").map((l) => `+ ${l}`)];
    return `Edited ${p}.\n${diff.join("\n")}`;
  },
};

export const runCommand = {
  name: "run_command",
  description:
    "Run a shell command in the workspace root and return its exit code and output. Use it for tests, builds and quick checks. Times out after 60 seconds.",
  permission: "exec",
  input_schema: {
    type: "object",
    properties: { command: { type: "string" } },
    required: ["command"],
    additionalProperties: false,
  },
  run({ command }, { root, signal }) {
    return new Promise((resolve) => {
      // Drop the test runner's marker so a nested `node --test` runs normally.
      const { NODE_TEST_CONTEXT, ...env } = process.env;
      const child = spawn(command, { cwd: root, shell: true, signal, timeout: 60_000, env });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (out += d));
      child.on("error", (err) => resolve(`Failed to start: ${err.message}`));
      child.on("close", (code) => resolve(clip(`exit code ${code}\n${out}`)));
    });
  },
};

export const BUILTIN_TOOLS = [listFiles, readFile, searchText, writeFile, editFile, runCommand];
