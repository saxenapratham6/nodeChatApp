import path from "node:path";
import fs from "node:fs/promises";
import os from "node:os";

// Every file tool resolves paths through here, so the model can't read or
// write outside the folder the run was started in.
export function resolveInside(root, relative) {
  const base = path.resolve(root);
  const target = path.resolve(base, relative ?? ".");
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`Path "${relative}" is outside the workspace`);
  }
  return target;
}

// Copy a folder into a fresh temp dir (used for the offline demo, so each
// run starts from the same buggy files).
export async function scratchCopy(source) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "relay-"));
  await fs.cp(source, dir, { recursive: true });
  return dir;
}
