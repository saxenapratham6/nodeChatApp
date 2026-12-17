# relay

**A small agent harness for Claude that you can read in one sitting.** Give it a task and a folder; it plans, calls tools, asks before it writes or runs anything, and streams every step to a live web console that several people can watch at once.

![relay fixing a bug in the offline demo: it reads the code, runs the failing tests, asks before editing, then shows the tests passing](docs/assets/relay-console.gif)

*The GIF is the offline demo: a scripted model drives the real tools, approvals and test run, so you can try it without an API key.*

This repo started in 2023 as a Socket.IO chat room (`git checkout legacy` to see it). The chat plumbing is still here, now carrying agent runs instead of messages: every run is a room, and anyone in the room can watch along and answer an approval.

## Try it in 30 seconds

```bash
git clone https://github.com/saxenapratham6/nodechatapp relay && cd relay
npm install
npm run demo            # web console on http://127.0.0.1:3000, offline demo
node bin/relay.js --mock   # the same demo in your terminal
```

With Claude:

```bash
ant auth login          # or: export ANTHROPIC_API_KEY=...
RELAY_WORKSPACE=~/code/my-project npm start
# or in a terminal
node bin/relay.js -w ~/code/my-project "add a --verbose flag to the CLI and a test for it"
```

## What's inside

| Piece | File | What it does |
| --- | --- | --- |
| Agent loop | [`src/agent.js`](src/agent.js) | Calls the model, runs the tools it asks for, feeds results back, stops on `end_turn`, a refusal, `max_tokens` or the turn limit. History is append-only. |
| Model: Claude | [`src/models/anthropic.js`](src/models/anthropic.js) | Official `@anthropic-ai/sdk`, streaming, adaptive thinking with summaries, `claude-opus-5-5` by default, server-side fallback if a turn is declined. |
| Model: scripted | [`src/models/scripted.js`](src/models/scripted.js) | Plays back a fixed script. Powers the offline demo and the tests. |
| Tools | [`src/tools/builtin.js`](src/tools/builtin.js) | `list_files`, `read_file`, `search_text`, `write_file`, `edit_file`, `run_command`. All paths are locked to the workspace. |
| Permissions | [`src/policy.js`](src/policy.js) | Each tool is `read`, `write` or `exec`. Each level is `allow`, `ask` or `deny`. Default: reads run, writes and commands ask. |
| Input checks | [`src/schema.js`](src/schema.js) | Tool inputs stream in eagerly, so every call is checked against its schema before it runs. |
| Transcripts | [`src/transcript.js`](src/transcript.js) | Every event as one JSON line in `<workspace>/.relay/`. |
| Web console | [`web/`](web) | Express + Socket.IO. Live thinking, tool cards, Approve/Deny buttons, follow-ups, shareable run links. |
| CLI | [`bin/relay.js`](bin/relay.js) | Same agent in a terminal, with y/N prompts for approvals. |

## How a run works

```mermaid
sequenceDiagram
    participant You
    participant Console as Web console / CLI
    participant Agent
    participant Claude
    participant Tools
    You->>Console: task
    Console->>Agent: run(task)
    loop until Claude stops asking for tools
        Agent->>Claude: messages + tool definitions (streamed)
        Claude-->>Console: thinking summary and text, live
        Claude->>Agent: tool_use blocks
        Agent->>Agent: check input against schema
        alt policy says ask
            Agent->>Console: approval card
            You->>Agent: Approve or Deny
        end
        Agent->>Tools: run (inside the workspace only)
        Tools-->>Agent: result
        Agent->>Claude: every tool_result in one message
    end
    Agent-->>Console: done + token totals
```

## Permissions

```bash
node bin/relay.js --policy write=allow,exec=ask "..."   # edits run freely, commands still ask
RELAY_POLICY=exec=deny npm start                         # never run commands
```

A declined call goes back to Claude as an error result ("The user declined this call."), so it can pick another approach or stop. A call is never run twice by mistake: every `tool_use` gets exactly one `tool_result`, and a test checks that.

## Add your own tool

```js
import { Agent, ToolRegistry, BUILTIN_TOOLS, AnthropicModel } from "./src/index.js";

const weather = {
  name: "get_weather",
  description: "Current weather for a city.",
  permission: "read",
  input_schema: {
    type: "object",
    properties: { city: { type: "string" } },
    required: ["city"],
    additionalProperties: false,
  },
  async run({ city }) {
    return `It's 18°C in ${city}.`;
  },
};

const agent = new Agent({
  model: new AnthropicModel(),
  tools: new ToolRegistry([...BUILTIN_TOOLS, weather]),
  root: process.cwd(),
  approve: async ({ name, input }) => askSomeone(name, input), // return true to allow
});
agent.on("text", ({ text }) => process.stdout.write(text));
await agent.run("Do I need a jacket in Boston?");
```

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `RELAY_MODEL` | `claude-opus-5-5` | Model id |
| `RELAY_EFFORT` | `high` | `low`, `medium`, `high`, `xhigh` or `max` |
| `RELAY_WORKSPACE` | current folder | Folder the web console's agent works in |
| `RELAY_POLICY` | `read=allow,write=ask,exec=ask` | Permission overrides |
| `PORT`, `HOST` | `3000`, `127.0.0.1` | Web console address |

## Tests

```bash
npm test
```

14 tests, no network needed: the full demo run, approvals and denials, schema errors, workspace escapes, unknown tools, refusals, the turn limit, transcripts, follow-ups, and a two-client Socket.IO run through the web console.

## Safety notes

- `run_command` runs a real shell in the workspace. Keep `exec=ask` unless you trust the task and the folder.
- The console binds to `127.0.0.1` by default. Anyone who can reach it can approve calls, so don't expose it publicly.
- Runs live in memory; restarting the server forgets them (the JSONL transcripts stay).

## License

MIT
