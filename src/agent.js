import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { validate } from "./schema.js";
import { decide, DEFAULT_POLICY } from "./policy.js";

export const DEFAULT_SYSTEM = `You are a careful software agent working inside one project folder.
Look before you change anything: list files and read the ones that matter.
Prefer small, targeted edits over rewriting whole files.
After a change, run the project's tests or another quick check to confirm it works.
Some tools need a person's approval. If a call is declined, take that as the answer and find another way or stop.
Finish with a short summary of what you changed and how you checked it.`;

/**
 * The agent loop. One Agent holds one conversation; call run() for the
 * first task and run() again for follow-ups.
 *
 * Events (all also written to the transcript, if one is given):
 *   turn       { turn }                      a model call is starting
 *   thinking   { text }                      summarized reasoning, streamed
 *   text       { text }                      assistant text, streamed
 *   tool_call  { id, name, input, decision } the model asked for a tool
 *   approval   { id, name, input }           waiting on a person
 *   tool_result{ id, name, ok, output, ms }
 *   usage      { input, output }             running token totals
 *   run_error  { message }
 *   done       { reason, text }
 */
export class Agent extends EventEmitter {
  constructor({
    model,
    tools,
    root,
    system = DEFAULT_SYSTEM,
    policy = DEFAULT_POLICY,
    approve = async () => false,
    maxTurns = 30,
    transcript = null,
  }) {
    super();
    this.id = randomUUID().slice(0, 8);
    this.model = model;
    this.tools = tools;
    this.root = root;
    this.system = system;
    this.policy = policy;
    this.approve = approve;
    this.maxTurns = maxTurns;
    this.transcript = transcript;
    this.messages = []; // append-only conversation history
    this.usage = { input: 0, output: 0 };
    this.controller = null;
  }

  emit(type, payload = {}) {
    this.transcript?.write({ type, ...payload });
    return super.emit(type, payload) | super.emit("event", { type, ...payload });
  }

  stop() {
    this.controller?.abort();
  }

  async run(task) {
    this.controller = new AbortController();
    const { signal } = this.controller;
    this.messages.push({ role: "user", content: task });
    this.transcript?.write({ type: "task", text: task });

    for (let turn = 1; turn <= this.maxTurns; turn++) {
      if (signal.aborted) return this.#finish("stopped");
      this.emit("turn", { turn });

      let message;
      try {
        message = await this.model.turn({
          system: this.system,
          messages: this.messages,
          tools: this.tools.definitions(),
          signal,
          onEvent: (e) => this.emit(e.type, { text: e.text }),
        });
      } catch (err) {
        if (signal.aborted) return this.#finish("stopped");
        this.emit("run_error", { message: err.message });
        return this.#finish("error", err.message);
      }

      this.usage.input += message.usage?.input_tokens ?? 0;
      this.usage.output += message.usage?.output_tokens ?? 0;
      this.emit("usage", { ...this.usage });

      const text = message.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      const calls = message.content.filter((b) => b.type === "tool_use");

      // A declined turn can stop part way through a tool call, so never run
      // that turn's tools.
      if (message.stop_reason === "refusal") return this.#finish("refusal", text);
      if (message.stop_reason === "pause_turn") {
        this.messages.push({ role: "assistant", content: message.content });
        continue;
      }
      if (message.stop_reason === "max_tokens" && calls.length) {
        return this.#finish("error", "A tool call was cut off at max_tokens.");
      }

      this.messages.push({ role: "assistant", content: message.content });
      if (calls.length === 0) return this.#finish(message.stop_reason ?? "end_turn", text);

      // Every tool_use gets exactly one tool_result, all in one user message.
      const results = [];
      for (const call of calls) results.push(await this.#runTool(call, signal));
      this.messages.push({ role: "user", content: results });
    }
    return this.#finish("max_turns");
  }

  async #runTool(call, signal) {
    const fail = (output) => {
      this.emit("tool_result", { id: call.id, name: call.name, ok: false, output, ms: 0 });
      return { type: "tool_result", tool_use_id: call.id, content: output, is_error: true };
    };

    const tool = this.tools.get(call.name);
    if (!tool) return fail(`There is no tool named ${call.name}.`);

    const check = validate(call.input, tool.input_schema);
    if (!check.ok) return fail(`Invalid input: ${check.errors.join("; ")}`);

    const decision = decide(tool, this.policy);
    this.emit("tool_call", {
      id: call.id,
      name: call.name,
      input: call.input,
      permission: tool.permission,
      decision,
    });

    if (decision === "deny") return fail("This tool is turned off for this run.");
    if (decision === "ask") {
      this.emit("approval", { id: call.id, name: call.name, input: call.input });
      const allowed = await this.approve({ id: call.id, name: call.name, input: call.input, tool });
      this.emit("approval_answer", { id: call.id, allowed });
      if (!allowed) return fail("The user declined this call.");
    }

    const started = Date.now();
    try {
      const output = String(await tool.run(call.input, { root: this.root, signal }));
      this.emit("tool_result", { id: call.id, name: call.name, ok: true, output, ms: Date.now() - started });
      return { type: "tool_result", tool_use_id: call.id, content: output };
    } catch (err) {
      return fail(`Error: ${err.message}`);
    }
  }

  #finish(reason, text = "") {
    this.emit("done", { reason, text, usage: { ...this.usage } });
    return { reason, text, usage: { ...this.usage } };
  }
}
