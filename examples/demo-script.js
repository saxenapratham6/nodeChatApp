// The script the offline demo plays back. The model is scripted; the tools,
// the approvals and the test run are real.
export const DEMO_TASK = "The bill splitter loses cents. Fix it and prove it with the tests.";

export const DEMO_STEPS = [
  {
    think: "I should see what's in the project before touching anything.",
    say: "Let me look at the project first.",
    tools: [{ name: "list_files", input: {} }],
  },
  {
    think: "Two files. The bug is probably in split.js, and the test shows what is expected.",
    tools: [
      { name: "read_file", input: { path: "split.js" } },
      { name: "read_file", input: { path: "split.test.js" } },
    ],
  },
  {
    think: "Math.floor drops the remainder, so 1000 / 3 gives 333 x 3 = 999. Let me confirm with the tests.",
    say: "Math.floor throws away the remainder. Running the tests to confirm.",
    tools: [{ name: "run_command", input: { command: "node --test" } }],
  },
  {
    think: "Confirmed: 999 instead of 1000. Give the first (total % people) people one extra cent.",
    say: "Confirmed. I'll hand the leftover cents to the first few people.",
    tools: [
      {
        name: "edit_file",
        input: {
          path: "split.js",
          old_text: "  return Array.from({ length: people }, () => share);",
          new_text:
            "  const remainder = totalCents - share * people;\n  return Array.from({ length: people }, (_, i) => share + (i < remainder ? 1 : 0));",
        },
      },
    ],
  },
  {
    say: "Running the tests again.",
    tools: [{ name: "run_command", input: { command: "node --test" } }],
  },
  {
    say: "Fixed. splitBill now gives the leftover cents to the first people in the list, so 1000 split 3 ways is 334, 333, 333. Both tests pass.",
  },
];
