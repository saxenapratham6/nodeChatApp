import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import {
  Agent,
  ToolRegistry,
  BUILTIN_TOOLS,
  ScriptedModel,
  Transcript,
  readTranscript,
  scratchCopy,
  parsePolicy,
} from "../src/index.js";
import { DEMO_STEPS, DEMO_TASK } from "../examples/demo-script.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const demoWorkspace = () => scratchCopy(path.join(here, "../examples/workspace"));
const allowAll = parsePolicy("write=allow,exec=allow");

function collect(agent) {
  const events = [];
  agent.on("event", (e) => events.push(e));
  return events;
}

test("offline demo fixes the bug end to end", async () => {
  const root = await demoWorkspace();
  const agent = new Agent({
    model: new ScriptedModel(DEMO_STEPS),
    tools: new ToolRegistry(BUILTIN_TOOLS),
    root,
    policy: allowAll,
  });
  const events = collect(agent);
  const result = await agent.run(DEMO_TASK);

  assert.equal(result.reason, "end_turn");
  const runs = events.filter((e) => e.type === "tool_result" && e.name === "run_command");
  assert.match(runs[0].output, /exit code 1/, "tests fail before the fix");
  assert.match(runs[1].output, /exit code 0/, "tests pass after the fix");
  assert.match(await fs.readFile(path.join(root, "split.js"), "utf8"), /remainder/);
});

test("every tool_use gets exactly one tool_result, in one user message", async () => {
  const root = await demoWorkspace();
  const agent = new Agent({
    model: new ScriptedModel(DEMO_STEPS),
    tools: new ToolRegistry(BUILTIN_TOOLS),
    root,
    policy: allowAll,
  });
  await agent.run(DEMO_TASK);
  const msgs = agent.messages;
  for (let i = 0; i < msgs.length; i++) {
    if (msgs[i].role !== "assistant") continue;
    const uses = msgs[i].content.filter((b) => b.type === "tool_use").map((b) => b.id);
    if (!uses.length) continue;
    const next = msgs[i + 1];
    assert.equal(next.role, "user");
    assert.deepEqual(
      next.content.map((b) => b.tool_use_id),
      uses,
    );
  }
});

test("a declined call becomes an error result and nothing changes", async () => {
  const root = await demoWorkspace();
  const before = await fs.readFile(path.join(root, "split.js"), "utf8");
  const asked = [];
  const agent = new Agent({
    model: new ScriptedModel(DEMO_STEPS),
    tools: new ToolRegistry(BUILTIN_TOOLS),
    root,
    approve: async ({ name }) => (asked.push(name), false),
  });
  await agent.run(DEMO_TASK);
  assert.deepEqual(asked, ["run_command", "edit_file", "run_command"]);
  assert.equal(await fs.readFile(path.join(root, "split.js"), "utf8"), before);
  const declined = agent.messages
    .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .filter((b) => b.type === "tool_result" && b.is_error);
  assert.equal(declined.length, 3);
  assert.match(declined[0].content, /declined/);
});

test("deny policy refuses without asking", async () => {
  const root = await demoWorkspace();
  let asked = 0;
  const agent = new Agent({
    model: new ScriptedModel([
      { tools: [{ name: "run_command", input: { command: "echo hi" } }] },
      { say: "ok" },
    ]),
    tools: new ToolRegistry(BUILTIN_TOOLS),
    root,
    policy: parsePolicy("exec=deny"),
    approve: async () => (asked++, true),
  });
  const events = collect(agent);
  await agent.run("try it");
  assert.equal(asked, 0);
  assert.match(events.find((e) => e.type === "tool_result").output, /turned off/);
});

test("invalid tool input is rejected before the tool runs", async () => {
  const root = await demoWorkspace();
  const agent = new Agent({
    model: new ScriptedModel([
      { tools: [{ name: "read_file", input: { file: "split.js" } }] },
      { say: "ok" },
    ]),
    tools: new ToolRegistry(BUILTIN_TOOLS),
    root,
  });
  const events = collect(agent);
  await agent.run("read it");
  const result = events.find((e) => e.type === "tool_result");
  assert.equal(result.ok, false);
  assert.match(result.output, /input.path is required/);
  assert.match(result.output, /input.file is not an allowed field/);
});

test("file tools can't leave the workspace", async () => {
  const root = await demoWorkspace();
  const agent = new Agent({
    model: new ScriptedModel([
      { tools: [{ name: "read_file", input: { path: "../../etc/passwd" } }] },
      { say: "ok" },
    ]),
    tools: new ToolRegistry(BUILTIN_TOOLS),
    root,
  });
  const events = collect(agent);
  await agent.run("read outside");
  assert.match(events.find((e) => e.type === "tool_result").output, /outside the workspace/);
});

test("unknown tools and max turns are handled", async () => {
  const root = await demoWorkspace();
  const loop = Array.from({ length: 5 }, () => ({ tools: [{ name: "teleport", input: {} }] }));
  const agent = new Agent({
    model: new ScriptedModel(loop),
    tools: new ToolRegistry(BUILTIN_TOOLS),
    root,
    maxTurns: 3,
  });
  const events = collect(agent);
  const result = await agent.run("go");
  assert.equal(result.reason, "max_turns");
  assert.match(events.find((e) => e.type === "tool_result").output, /no tool named teleport/);
});

test("a refused turn never runs its tools", async () => {
  const root = await demoWorkspace();
  const model = {
    name: "refuser",
    async turn() {
      return {
        content: [{ type: "tool_use", id: "t1", name: "write_file", input: { path: "x", contents: "y" } }],
        stop_reason: "refusal",
      };
    },
  };
  const agent = new Agent({ model, tools: new ToolRegistry(BUILTIN_TOOLS), root, policy: allowAll });
  const result = await agent.run("write");
  assert.equal(result.reason, "refusal");
  await assert.rejects(fs.access(path.join(root, "x")));
});

test("transcript records every event as JSON lines", async () => {
  const root = await demoWorkspace();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "relay-t-"));
  const transcript = new Transcript(dir, "run");
  const agent = new Agent({
    model: new ScriptedModel(DEMO_STEPS),
    tools: new ToolRegistry(BUILTIN_TOOLS),
    root,
    policy: allowAll,
    transcript,
  });
  await agent.run(DEMO_TASK);
  await transcript.close();
  const lines = readTranscript(transcript.file);
  assert.equal(lines[0].type, "task");
  assert.equal(lines.at(-1).type, "done");
  assert.ok(lines.every((l) => l.at));
});

test("follow-ups continue the same conversation", async () => {
  const root = await demoWorkspace();
  const agent = new Agent({
    model: new ScriptedModel([{ say: "first" }, { say: "second" }]),
    tools: new ToolRegistry(BUILTIN_TOOLS),
    root,
  });
  await agent.run("one");
  const second = await agent.run("two");
  assert.equal(second.text, "second");
  assert.deepEqual(
    agent.messages.map((m) => m.role),
    ["user", "assistant", "user", "assistant"],
  );
});
