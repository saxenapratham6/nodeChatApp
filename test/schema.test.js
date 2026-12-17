import { test } from "node:test";
import assert from "node:assert/strict";
import { validate, parsePolicy, ToolRegistry, BUILTIN_TOOLS } from "../src/index.js";

test("validate accepts good input and names every problem in bad input", () => {
  const schema = {
    type: "object",
    properties: { n: { type: "integer" }, mode: { type: "string", enum: ["a", "b"] } },
    required: ["n"],
    additionalProperties: false,
  };
  assert.equal(validate({ n: 2, mode: "a" }, schema).ok, true);
  const bad = validate({ mode: "c", extra: 1 }, schema);
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 3);
});

test("parsePolicy overrides levels and rejects typos", () => {
  assert.deepEqual(parsePolicy("write=allow"), { read: "allow", write: "allow", exec: "ask" });
  assert.throws(() => parsePolicy("exec=maybe"));
  assert.throws(() => parsePolicy("network=allow"));
});

test("registry definitions are sorted and carry no run functions", () => {
  const defs = new ToolRegistry(BUILTIN_TOOLS).definitions();
  const names = defs.map((d) => d.name);
  assert.deepEqual(names, [...names].sort());
  assert.ok(defs.every((d) => !("run" in d) && !("permission" in d)));
});
