// Live console for the harness. Built on the same Express + Socket.IO stack
// as the original chat app: each run is a room, so several people can watch
// one agent work and any of them can answer an approval.
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import express from "express";
import { Server } from "socket.io";
import {
  Agent,
  ToolRegistry,
  BUILTIN_TOOLS,
  AnthropicModel,
  ScriptedModel,
  Transcript,
  scratchCopy,
  parsePolicy,
} from "../src/index.js";
import { DEMO_STEPS, DEMO_TASK } from "../examples/demo-script.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export function createConsole({
  forceMock = false,
  WORKSPACE = path.resolve(process.cwd()),
  policy = "",
  demoDelayMs = 40,
} = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  app.use(express.static(path.join(here, "public")));
  app.get("/api/config", (_req, res) =>
    res.json({
      mockOnly: forceMock,
      workspace: WORKSPACE,
      demoTask: DEMO_TASK,
    }),
  );

  const runs = new Map(); // runId -> { agent, log, pending: Map<callId, resolve>, task }

  function roomSize(id) {
    return io.sockets.adapter.rooms.get(id)?.size ?? 0;
  }

  async function startRun({ task, mock }) {
    const useMock = forceMock || mock;
    const root = useMock ? await scratchCopy(path.join(here, "../examples/workspace")) : WORKSPACE;
    const pending = new Map();
    const agent = new Agent({
      model: useMock ? new ScriptedModel(DEMO_STEPS, { delayMs: demoDelayMs }) : new AnthropicModel(),
      root,
      tools: new ToolRegistry(BUILTIN_TOOLS),
      policy: parsePolicy(policy),
      transcript: new Transcript(path.join(root, ".relay"), `${Date.now()}`),
      approve: ({ id }) => new Promise((resolve) => pending.set(id, resolve)),
    });
    const run = {
      agent,
      pending,
      log: [],
      task: useMock ? DEMO_TASK : task,
      model: agent.model.name,
      root,
    };
    runs.set(agent.id, run);

    agent.on("event", (event) => {
      run.log.push(event);
      io.to(agent.id).emit("event", event);
    });
    return run;
  }

  io.on("connection", (socket) => {
    socket.on("start", async ({ task, mock }, reply) => {
      if (!task?.trim() && !mock && !forceMock) return reply?.({ error: "Type a task first." });
      const run = await startRun({ task, mock });
      socket.join(run.agent.id);
      reply?.({
        runId: run.agent.id,
        task: run.task,
        model: run.model,
        root: run.root,
      });
      run.agent.run(run.task);
    });

    socket.on("join", (runId, reply) => {
      const run = runs.get(runId);
      if (!run) return reply?.({ error: "No run with that id." });
      socket.join(runId);
      reply?.({
        runId,
        task: run.task,
        model: run.model,
        root: run.root,
        log: run.log,
      });
      io.to(runId).emit("watchers", roomSize(runId));
    });

    socket.on("approve", ({ runId, id, allowed }) => {
      const run = runs.get(runId);
      const resolve = run?.pending.get(id);
      if (!resolve) return;
      run.pending.delete(id);
      resolve(Boolean(allowed));
    });

    socket.on("followup", ({ runId, text }) => {
      const run = runs.get(runId);
      if (run && text?.trim()) run.agent.run(text);
    });

    socket.on("stop", (runId) => runs.get(runId)?.agent.stop());

    socket.on("disconnecting", () => {
      for (const room of socket.rooms) if (runs.has(room)) io.to(room).emit("watchers", roomSize(room) - 1);
    });
  });

  return { app, server, io, runs };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const forceMock = process.argv.includes("--mock");
  const PORT = Number(process.env.PORT ?? 3000);
  const HOST = process.env.HOST ?? "127.0.0.1";
  const WORKSPACE = path.resolve(process.env.RELAY_WORKSPACE ?? process.cwd());
  const { server } = createConsole({
    forceMock,
    WORKSPACE,
    policy: process.env.RELAY_POLICY ?? "",
  });
  server.listen(PORT, HOST, () => {
    console.log(`relay console on http://${HOST}:${PORT}${forceMock ? "  (offline demo)" : ""}`);
    console.log(`workspace: ${WORKSPACE}`);
  });
}
