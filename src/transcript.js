import fs from "node:fs";
import path from "node:path";

// One JSON object per line: every event the agent emits, with a timestamp.
// Easy to grep, easy to replay, easy to diff between runs.
export class Transcript {
  constructor(dir, runId) {
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, `${runId}.jsonl`);
    this.stream = fs.createWriteStream(this.file, { flags: "a" });
  }
  write(event) {
    this.stream.write(JSON.stringify({ at: new Date().toISOString(), ...event }) + "\n");
  }
  close() {
    return new Promise((resolve) => this.stream.end(resolve));
  }
}

export function readTranscript(file) {
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
