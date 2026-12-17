const socket = io();
const $ = (id) => document.getElementById(id);
const timeline = $("timeline");
let runId = null;
let streaming = null; // { kind, el } for the card currently receiving deltas
const toolCards = new Map();

const config = await fetch("/api/config").then((r) => r.json());
$("where").textContent = `workspace: ${config.workspace}`;
if (config.mockOnly) {
  $("mock").checked = true;
  $("mock").disabled = true;
  $("task").value = config.demoTask;
}
$("mock").addEventListener("change", () => {
  if ($("mock").checked) $("task").value = config.demoTask;
});

function card(cls, label) {
  const el = document.createElement("div");
  el.className = `card ${cls}`;
  if (label) el.innerHTML = `<div class="label">${label}</div>`;
  timeline.append(el);
  el.scrollIntoView({ block: "end", behavior: "smooth" });
  return el;
}

function appendStream(kind, text) {
  if (streaming?.kind !== kind) {
    const el = card(kind, kind === "thinking" ? "thinking" : "agent");
    const body = document.createElement("div");
    el.append(body);
    streaming = { kind, body };
  }
  streaming.body.textContent += text;
}

function setLive(live) {
  document.querySelector(".dot").classList.toggle("live", live);
  $("go").disabled = live;
  $("stop").disabled = !live;
}

function render(event) {
  switch (event.type) {
    case "turn":
      streaming = null;
      $("turns").textContent = `turn ${event.turn}`;
      setLive(true);
      break;
    case "thinking":
    case "text":
      appendStream(event.type, event.text);
      break;
    case "usage":
      $("tokens").textContent = `${(event.input + event.output).toLocaleString()} tokens`;
      break;
    case "tool_call": {
      streaming = null;
      const el = card("tool");
      el.innerHTML = `<div class="head"><span class="name">${event.name}</span>
        <span class="chip">${event.permission}</span><span class="chip ${event.decision}">${event.decision}</span></div>
        <pre>${escapeHtml(JSON.stringify(event.input, null, 2))}</pre>`;
      toolCards.set(event.id, el);
      break;
    }
    case "approval": {
      const el = toolCards.get(event.id);
      const box = document.createElement("div");
      box.className = "approval";
      box.innerHTML = `<button>Approve</button><button class="deny">Deny</button>`;
      const [yes, no] = box.querySelectorAll("button");
      const answer = (allowed) => socket.emit("approve", { runId, id: event.id, allowed });
      yes.onclick = () => answer(true);
      no.onclick = () => answer(false);
      el.append(box);
      break;
    }
    case "approval_answer": {
      const el = toolCards.get(event.id);
      el.querySelector(".approval")?.remove();
      const chip = el.querySelector(".chip.ask");
      if (chip) {
        chip.textContent = event.allowed ? "approved" : "declined";
        chip.className = `chip ${event.allowed ? "allow" : "deny"}`;
      }
      break;
    }
    case "tool_result": {
      const el = toolCards.get(event.id) ?? card("tool");
      if (!event.ok) el.classList.add("failed");
      const pre = document.createElement("pre");
      pre.textContent = event.output;
      el.append(pre);
      break;
    }
    case "run_error":
      card("done bad", "error").append(event.message);
      break;
    case "done": {
      streaming = null;
      setLive(false);
      const el = card(`done ${event.reason === "end_turn" ? "" : "bad"}`, `finished · ${event.reason}`);
      el.append(
        `${event.usage.input.toLocaleString()} input / ${event.usage.output.toLocaleString()} output tokens`,
      );
      $("followup").hidden = false;
      break;
    }
  }
}

function escapeHtml(s) {
  return s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
}

function showRun({ task, model, root }) {
  timeline.innerHTML = "";
  toolCards.clear();
  streaming = null;
  card("task", "task").append(task);
  $("model").textContent = model;
  $("where").textContent = `workspace: ${root}  ·  share this run: ${location.origin}/#${runId}`;
}

$("go").onclick = () => {
  socket.emit("start", { task: $("task").value, mock: $("mock").checked }, (res) => {
    if (res.error) return alert(res.error);
    runId = res.runId;
    location.hash = runId;
    showRun(res);
  });
};
$("stop").onclick = () => socket.emit("stop", runId);
$("followup").onsubmit = (e) => {
  e.preventDefault();
  const text = $("followup-text").value;
  if (!text.trim()) return;
  card("task", "you").append(text);
  socket.emit("followup", { runId, text });
  $("followup-text").value = "";
};

socket.on("event", render);
socket.on("watchers", (n) => ($("watchers").textContent = `${n} watching`));

// Opening a shared link (#runId) joins that run and replays what happened so far.
if (location.hash.length > 1) {
  socket.emit("join", location.hash.slice(1), (res) => {
    if (res.error) return;
    runId = res.runId;
    showRun(res);
    res.log.forEach(render);
  });
}
