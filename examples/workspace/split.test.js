import { test } from "node:test";
import assert from "node:assert/strict";
import { splitBill } from "./split.js";

test("shares add up to the total", () => {
  const shares = splitBill(1000, 3);
  assert.equal(shares.reduce((a, b) => a + b, 0), 1000);
});

test("nobody pays more than one cent extra", () => {
  const shares = splitBill(1000, 3);
  assert.ok(Math.max(...shares) - Math.min(...shares) <= 1);
});
