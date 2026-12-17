// A stand-in model that plays back a fixed script. The tools still run for
// real, so the offline demo and the tests exercise the whole harness
// without an API key.
//
// A step is { think?, say?, tools?: [{ name, input }] }. A step with tools
// ends in stop_reason "tool_use"; the last step should have none.
export class ScriptedModel {
  constructor(steps, { name = "scripted-demo", delayMs = 0 } = {}) {
    this.steps = steps;
    this.name = name;
    this.delayMs = delayMs;
    this.index = 0;
    this.ids = 0;
  }

  async #emitSlowly(type, text, onEvent, signal) {
    for (const word of text.split(/(?<=\s)/)) {
      if (signal?.aborted) throw new Error("aborted");
      onEvent({ type, text: word });
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    }
  }

  async turn({ onEvent = () => {}, signal }) {
    const step = this.steps[this.index++] ?? { say: "I have nothing left to do." };
    const content = [];
    if (step.think) {
      await this.#emitSlowly("thinking", step.think, onEvent, signal);
      content.push({ type: "thinking", thinking: step.think, signature: "scripted" });
    }
    if (step.say) {
      await this.#emitSlowly("text", step.say, onEvent, signal);
      content.push({ type: "text", text: step.say });
    }
    for (const call of step.tools ?? []) {
      content.push({ type: "tool_use", id: `toolu_demo_${++this.ids}`, name: call.name, input: call.input });
    }
    return {
      role: "assistant",
      model: this.name,
      content,
      stop_reason: step.tools?.length ? "tool_use" : "end_turn",
      usage: { input_tokens: 0, output_tokens: 0 },
    };
  }
}
