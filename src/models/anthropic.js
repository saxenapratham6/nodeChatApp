import Anthropic, { CredentialsError } from "@anthropic-ai/sdk";

// Talks to Claude through the official SDK. One call = one assistant turn.
// - streaming, so long turns never hit an HTTP timeout
// - adaptive thinking with summarized display, so the console can show
//   what the model is weighing
// - eager input streaming on every tool; the agent validates inputs itself
// - server-side fallbacks: if a turn is declined, the API retries it on a
//   fallback model inside the same call
export class AnthropicModel {
  constructor({
    model = process.env.RELAY_MODEL ?? "claude-opus-5-5",
    effort = process.env.RELAY_EFFORT ?? "high",
    maxTokens = 64_000,
    client = new Anthropic(),
  } = {}) {
    this.name = model;
    this.effort = effort;
    this.maxTokens = maxTokens;
    this.client = client;
  }

  async turn({ system, messages, tools, signal, onEvent = () => {} }) {
    let retries = 0;
    for (;;) {
      const stream = this.client.beta.messages.stream(
        {
          model: this.name,
          max_tokens: this.maxTokens,
          system,
          messages,
          tools: tools.map((t) => ({ ...t, eager_input_streaming: true })),
          thinking: { type: "adaptive", display: "summarized" },
          output_config: { effort: this.effort },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
        },
        { signal },
      );
      stream.on("streamEvent", (event) => {
        if (event.type !== "content_block_delta") return;
        if (event.delta.type === "text_delta") onEvent({ type: "text", text: event.delta.text });
        if (event.delta.type === "thinking_delta") onEvent({ type: "thinking", text: event.delta.thinking });
      });
      try {
        return await stream.finalMessage();
      } catch (err) {
        // API errors (rate limits, auth, bad requests) and missing
        // credentials go up to the caller.
        // Anything else is a dropped connection or a tool input that could
        // not be parsed: re-issue the same turn a couple of times.
        if (err instanceof CredentialsError) {
          throw new Error(
            "No Claude credentials found. Run `ant auth login` or set ANTHROPIC_API_KEY, or try the offline demo.",
          );
        }
        if (err instanceof Anthropic.APIError) throw err;
        if (signal?.aborted || retries++ >= 2) throw err;
        onEvent({ type: "notice", text: "Stream broke off, retrying the turn." });
      }
    }
  }
}
