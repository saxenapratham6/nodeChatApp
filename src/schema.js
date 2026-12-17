// A deliberately small JSON Schema checker for tool inputs.
// It covers what tool schemas in this repo use: object, string, number,
// integer, boolean, array, required, enum and additionalProperties: false.
// Tool inputs are streamed eagerly, so the API no longer validates them for
// us; every call is checked here before a tool runs.

export function validate(value, schema, path = "input") {
  const errors = [];
  check(value, schema, path, errors);
  return { ok: errors.length === 0, errors };
}

function typeOf(v) {
  if (Array.isArray(v)) return "array";
  if (v === null) return "null";
  if (Number.isInteger(v)) return "integer";
  return typeof v;
}

function check(value, schema, path, errors) {
  if (!schema) return;
  const actual = typeOf(value);
  if (schema.type) {
    const okType = schema.type === actual || (schema.type === "number" && actual === "integer");
    if (!okType) {
      errors.push(`${path} should be ${schema.type}, got ${actual}`);
      return;
    }
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path} should be one of ${schema.enum.join(", ")}`);
  }
  if (schema.type === "object") {
    for (const key of schema.required ?? []) {
      if (!(key in value)) errors.push(`${path}.${key} is required`);
    }
    for (const [key, v] of Object.entries(value)) {
      const sub = schema.properties?.[key];
      if (sub) check(v, sub, `${path}.${key}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${path}.${key} is not an allowed field`);
    }
  }
  if (schema.type === "array" && schema.items) {
    value.forEach((item, i) => check(item, schema.items, `${path}[${i}]`, errors));
  }
}
