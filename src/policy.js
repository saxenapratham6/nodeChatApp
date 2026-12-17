// Permission policy: each tool declares what it touches, and the policy says
// what happens for that level. "allow" runs it, "ask" waits for a person,
// "deny" refuses without asking.
export const DEFAULT_POLICY = Object.freeze({
  read: "allow",
  write: "ask",
  exec: "ask",
});

export function decide(tool, policy = DEFAULT_POLICY) {
  return policy[tool.permission] ?? "ask";
}

export function parsePolicy(spec, base = DEFAULT_POLICY) {
  // "write=allow,exec=deny"
  const out = { ...base };
  for (const part of (spec ?? "").split(",").filter(Boolean)) {
    const [level, mode] = part.split("=").map((s) => s.trim());
    if (!["read", "write", "exec"].includes(level)) throw new Error(`Unknown level ${level}`);
    if (!["allow", "ask", "deny"].includes(mode)) throw new Error(`Unknown mode ${mode}`);
    out[level] = mode;
  }
  return out;
}
