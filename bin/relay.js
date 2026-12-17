#!/usr/bin/env node
import { parseArgs } from "node:util";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import {
  Agent,
  ToolRegistry,
  BUILTIN_TOOLS,
  AnthropicModel,
  ScriptedModel,
  Transcript,
  parsePolicy,
  scratchCopy,
} from "../src/index.js";
import { DEMO_STEPS, DEMO_TASK } from "../examples/demo-script.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    mock: { type: "boolean", default: false },
    workspace: { type: "string", short: "w" },
    policy: { type: "string", default: "" },
    "max-turns": { type: "string", default: "30" },
    model: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

if (values.help) {
  console.log(`relay: run an agent on a folder

  relay "task" [-w folder] [--policy write=allow,exec=ask] [--model id] [--max-turns n]
  relay --mock                 offline demo, no API key needed

Write and exec tools ask before they run unless --policy says otherwise.`);
  process.exit(0);
}

const c = (code) => (s) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const dim = c(2),
  cyan = c(36),
  green = c(32),
  red = c(31),
  yellow = c(33),
  bold = c(1);

const mock = values.mock;
const root = mock
  ? await scratchCopy(path.join(here, "../examples/workspace"))
  : path.resolve(values.workspace ?? process.cwd());
const task = mock ? DEMO_TASK : positionals.join(" ");
if (!task) {
  console.error('Give a task, for example: relay "add a --verbose flag"  (or relay --mock)');
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const model = mock
  ? new ScriptedModel(DEMO_STEPS, { delayMs: 25 })
  : new AnthropicModel({ model: values.model });
const agent = new Agent({
  model,
  root,
  tools: new ToolRegistry(BUILTIN_TOOLS),
  policy: parsePolicy(values.policy),
  maxTurns: Number(values["max-turns"]),
  transcript: new Transcript(path.join(root, ".relay"), new Date().toISOString().replace(/[:.]/g, "-")),
  approve: async ({ name, input }) => {
    try {
      const answer = await rl.question(yellow(`\n  allow ${name} ${JSON.stringify(input)}? [y/N] `));
      return /^y(es)?$/i.test(answer.trim());
    } catch {
      return false; // no terminal to ask (stdin closed): treat as "no"
    }
  },
});

let mode = null;
const section = (m) => {
  if (mode !== m) process.stdout.write("\n");
  mode = m;
};
agent.on("turn", ({ turn }) => {
  section("turn");
  console.log(dim(`── turn ${turn} · ${model.name}`));
});
agent.on("thinking", ({ text }) => {
  section("think");
  process.stdout.write(dim(text));
});
agent.on("text", ({ text }) => {
  section("text");
  process.stdout.write(text);
});
agent.on("tool_call", ({ name, input, decision }) => {
  section("tool");
  console.log(cyan(`  → ${name} `) + dim(JSON.stringify(input)) + dim(`  [${decision}]`));
});
agent.on("tool_result", ({ ok, output, ms }) => {
  const first = output.split("\n").slice(0, 6).join("\n    ");
  console.log((ok ? green("  ✓ ") : red("  ✗ ")) + dim(`${ms}ms\n    ${first}`));
});
agent.on("run_error", ({ message }) => console.error(red(`\nerror: ${message}`)));
process.on("SIGINT", () => agent.stop());

console.log(bold(`relay · ${root}`));
const result = await agent.run(task);
console.log(
  `\n\n${bold("done")} (${result.reason}) · ${result.usage.input} in / ${result.usage.output} out tokens`,
);
console.log(dim(`transcript: ${agent.transcript.file}`));
await agent.transcript.close();
rl.close();
