import { test } from "node:test";
import assert from "node:assert/strict";
import { io as connect } from "socket.io-client";
import { createConsole } from "../web/server.js";

test("web console runs the demo, asks for approval, and lets a second viewer join", async () => {
  const { server, io } = createConsole({ forceMock: true, demoDelayMs: 0 });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const alice = connect(url);
  const bob = connect(url);
  try {
    const events = [];
    const done = new Promise((resolve) => {
      alice.on("event", (e) => {
        events.push(e);
        if (e.type === "approval") alice.emit("approve", { runId, id: e.id, allowed: true });
        if (e.type === "done") resolve(e);
      });
    });
    const { runId } = await alice.emitWithAck("start", { mock: true });
    const joined = await bob.emitWithAck("join", runId);
    assert.equal(joined.runId, runId);

    const result = await done;
    assert.equal(result.reason, "end_turn");
    assert.equal(events.filter((e) => e.type === "approval").length, 3);
    const lastTest = events.filter((e) => e.type === "tool_result" && e.name === "run_command").at(-1);
    assert.match(lastTest.output, /exit code 0/);
  } finally {
    alice.close();
    bob.close();
    io.close();
  }
});
