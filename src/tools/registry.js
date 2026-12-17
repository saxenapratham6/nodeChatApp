// Holds the tools an agent may call. A tool is a plain object:
//   { name, description, input_schema, permission: "read"|"write"|"exec", run(input, ctx) }
export class ToolRegistry {
  constructor(tools = []) {
    this.tools = new Map();
    tools.forEach((t) => this.add(t));
  }
  add(tool) {
    for (const key of ["name", "description", "input_schema", "permission", "run"]) {
      if (!tool[key]) throw new Error(`Tool is missing "${key}"`);
    }
    this.tools.set(tool.name, tool);
    return this;
  }
  get(name) {
    return this.tools.get(name);
  }
  // What the model sees. Sorted so the request prefix stays byte-stable and
  // prompt caching keeps working across turns.
  definitions() {
    return [...this.tools.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ name, description, input_schema }) => ({ name, description, input_schema }));
  }
}
