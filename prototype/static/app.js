"use strict";

const HOUR_START = 6, HOUR_END = 22, PX = 0.6; // px per minute
let V = null;
const ui = { week: null, mode: "accepted", option: "a", editing: null, lastProposal: null };

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const y = (min) => (min - HOUR_START * 60) * PX;
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const v = await res.json();
  if (v.days) { V = v; render(); }
  const err = $("error");
  err.hidden = !v.error;
  err.textContent = v.error ? `⚠ ${v.error}` : "";
}

function render() {
  const p = V.proposal;
  if (p && p.id !== ui.lastProposal) { ui.mode = "proposed"; ui.option = p.options[0].id; ui.editing = null; }
  if (!p) ui.mode = "accepted";
  ui.lastProposal = p ? p.id : null;
  const todayIdx = V.days.findIndex((d) => d.is_today);
  if (ui.week === null || ui.weekFor !== V.today) { ui.week = todayIdx >= 7 ? 1 : 0; ui.weekFor = V.today; }
  $("now").textContent = `${V.now} · ${V.timezone}`;
  $("goal").textContent = `${V.goal.race} · ${V.goal.date} · ${V.briefing.weeks_to_race} weeks to go`;
  renderScenario(); renderBriefing(); renderProposal(); renderCheckin();
  renderPlan(); renderTasks(); renderLog(); renderCalendar();
}

/* ---------- scenario ---------- */
function renderScenario() {
  const sc = V.scenarios.find((s) => s.id === V.scenario);
  $("scenario-card").innerHTML = `
    <h2>Demo scenario</h2>
    <div class="row">
      <select id="sc-select">${V.scenarios.map((s) => `<option value="${s.id}" ${s.id === V.scenario ? "selected" : ""}>${esc(s.title)}</option>`).join("")}</select>
      <button class="ghost small" id="sc-reset">Restart</button>
    </div>
    <p class="muted small">${esc(sc.description)}</p>
    <div class="scenario-steps">${sc.steps.map((st) => `<button data-step="${st.id}">▶ ${esc(st.label)}</button>`).join("") || '<span class="muted small">No scripted steps. Use the panels below.</span>'}</div>`;
  $("sc-select").onchange = (e) => { ui.week = null; api("/api/reset", { scenario: e.target.value }); };
  $("sc-reset").onclick = () => { ui.week = null; api("/api/reset", { scenario: V.scenario }); };
  document.querySelectorAll("[data-step]").forEach((b) => b.onclick = () => api("/api/step", { scenario: V.scenario, step: b.dataset.step }));
}

/* ---------- briefing ---------- */
function renderBriefing() {
  const b = V.briefing;
  const tasks = b.tasks.length ? `<p class="small"><b>Race prep in this run:</b> ${b.tasks.map(esc).join(", ")}</p>` : "";
  const open = b.open_tasks.length ? `<p class="small"><span class="pill open">open</span> ${b.open_tasks.map(esc).join(", ")}</p>` : "";
  const status = b.status && !["planned", "rest"].includes(b.status) ? ` <span class="pill">${b.status}</span>` : "";
  $("briefing-card").innerHTML = `
    <div class="brief-head"><h2>Today's briefing</h2><span class="muted small">${esc(b.date)}</span></div>
    <h3>${esc(b.headline)}${status}</h3>
    ${b.when ? `<div class="brief-when">${esc(b.when)}</div>` : ""}
    <p class="small">${esc(b.structure)}</p>
    <p class="small muted">${esc(b.why)}</p>
    ${tasks}${open}
    ${b.next ? `<p class="small muted">Next: ${esc(b.next)}</p>` : ""}
    ${b.pending_proposal ? `<div class="banner small">A plan update is waiting for your review ↓</div>` : ""}`;
}

/* ---------- proposal ---------- */
function snapText(s) {
  if (!s) return "—";
  const base = `${typeLabel(s.type)} ${s.duration}′`;
  if (s.status === "dropped") return `<s>${base}</s> dropped`;
  if (s.status === "unplaced") return `${base} · unplaced`;
  return `${base} · ${s.day} ${s.start}`;
}
const TYPE_LABEL = { easy: "Easy", recovery: "Recovery", long: "Long run", tempo: "Tempo", intervals: "Intervals" };
const typeLabel = (t) => TYPE_LABEL[t] || t;

function renderProposal() {
  const card = $("proposal-card");
  const p = V.proposal;
  if (!p) {
    card.innerHTML = `<h2>Plan update</h2><p class="muted small">No pending proposal. RunFlex only alerts you when a change actually breaks the accepted plan.</p>`;
    return;
  }
  const o = p.options.find((x) => x.id === ui.option) || p.options[0];
  const tabs = p.options.length > 1 ? `<div class="tabs">${p.options.map((x) => `<button data-opt="${x.id}" class="${x.id === o.id ? "on" : ""}">${esc(x.label)}</button>`).join("")}</div>` : `<div class="muted small">${esc(o.label)}</div>`;
  const changes = o.changes.map((c) => {
    const editable = c.after && c.after.status === "planned";
    const editing = ui.editing === c.session_id;
    const s = o.sessions.find((x) => x.id === c.session_id);
    return `<div class="change">
      <span class="pill k-${c.kind}">${c.kind}</span>
      <div class="fromto">${snapText(c.before)} → ${snapText(c.after)}</div>
      <div class="reason">${esc(c.reason)}</div>
      ${editable && !editing ? `<button class="ghost small" data-edit="${c.session_id}">Edit</button>` : ""}
      ${editing ? `<div class="edit-row">start <input type="time" id="ed-start" value="${s.start}"> min <input type="number" id="ed-dur" value="${s.duration}" min="10" max="240"><button class="small" id="ed-save">Save</button><button class="ghost small" id="ed-cancel">Cancel</button></div>` : ""}
    </div>`;
  }).join("") || `<p class="small muted">No session changes in this option.</p>`;
  const tch = o.task_changes.map((t) => `<div class="small"><span class="pill ${t.status}">${t.status}</span> <b>${esc(t.title)}</b> ${esc(t.what)}</div>`).join("");
  const notes = o.notes.map((n) => `<div class="small muted">• ${esc(n)}</div>`).join("");
  const qs = o.questions.map((q) => `<div class="question small">${esc(q.text)}
      <div class="row" style="margin-top:6px">${q.answer === "yes" ? `<b>✓ You said yes</b>` : `<button class="small" data-q="${q.id}" data-a="yes">Yes, it's free</button><button class="ghost small" data-q="${q.id}" data-a="no">No, I'm busy</button>`}</div></div>`).join("");
  const checks = `<ul class="checks">${o.checks.map((c) => `<li class="${c.ok ? "" : "fail"}">${esc(c.name)}${c.detail ? ` — ${esc(c.detail)}` : ""}</li>`).join("")}</ul>`;
  const hasToday = o.sessions.some((s) => s.date === V.today && s.status === "planned");
  card.innerHTML = `
    <h2>Plan update · needs your approval</h2>
    <div class="small"><b>${esc(p.trigger)}</b></div>
    ${tabs}
    <p class="small">${esc(o.summary)}</p>
    ${changes}${tch}${notes}${qs}
    <div class="small muted" style="margin-top:8px">Validation before showing:</div>${checks}
    <div class="actions">
      <button id="p-apply" ${o.can_apply ? "" : "disabled"} title="${o.can_apply ? "" : "Answer the question / fix failed checks first"}">Apply</button>
      ${hasToday ? `<button class="ghost" id="p-rest">Rest today instead</button>` : ""}
      <button class="danger" id="p-dismiss">Dismiss</button>
    </div>`;
  card.querySelectorAll("[data-opt]").forEach((b) => b.onclick = () => { ui.option = b.dataset.opt; ui.editing = null; render(); });
  card.querySelectorAll("[data-q]").forEach((b) => b.onclick = () => api("/api/answer", { proposal_id: p.id, question_id: b.dataset.q, answer: b.dataset.a }));
  card.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => { ui.editing = b.dataset.edit; renderProposal(); });
  if ($("ed-save")) {
    $("ed-save").onclick = () => { const sid = ui.editing; ui.editing = null; api("/api/edit", { proposal_id: p.id, option_id: o.id, session_id: sid, start: $("ed-start").value, duration: Number($("ed-dur").value) }); };
    $("ed-cancel").onclick = () => { ui.editing = null; renderProposal(); };
  }
  $("p-apply").onclick = () => api("/api/apply", { proposal_id: p.id, option_id: o.id });
  if ($("p-rest")) $("p-rest").onclick = () => api("/api/rest-today", { proposal_id: p.id, option_id: o.id });
  $("p-dismiss").onclick = () => api("/api/dismiss", { proposal_id: p.id });
}

/* ---------- check-in ---------- */
function renderCheckin() {
  const c = V.checkin_candidates;
  const card = $("checkin-card");
  if (!c.length) {
    card.innerHTML = `<h2>Workout check-in</h2><p class="muted small">Nothing to check in yet. Sessions from today or earlier appear here.</p>`;
    return;
  }
  const sel = ui.checkinSid && c.some((s) => s.id === ui.checkinSid) ? ui.checkinSid : c[c.length - 1].id;
  const tasks = V.tasks.filter((t) => t.session && t.session.id === sel && t.status !== "closed");
  card.innerHTML = `
    <h2>Workout check-in</h2>
    <div class="stack small">
      <select id="ci-session">${c.map((s) => `<option value="${s.id}" ${s.id === sel ? "selected" : ""}>${s.date.slice(5)} · ${esc(s.label)} ${s.duration}′</option>`).join("")}</select>
      <div class="row">
        <label class="inline"><input type="radio" name="ci-out" value="completed" checked> completed</label>
        <label class="inline"><input type="radio" name="ci-out" value="shortened"> shortened</label>
        <label class="inline"><input type="radio" name="ci-out" value="skipped"> skipped</label>
      </div>
      <div class="row" id="ci-done-row">Effort <input type="range" id="ci-rpe" min="1" max="10" value="4"> <b id="ci-rpe-v">4</b>/10
        <span id="ci-dur-wrap" hidden>· ran <input type="number" id="ci-dur" style="width:60px" min="5"> min</span></div>
      <div class="row" id="ci-reason-row" hidden>Reason
        <select id="ci-reason">
          <option value="assignment">assignment</option><option value="exam">exam</option><option value="work">work</option>
          <option value="travel">travel</option><option value="fatigue">fatigue</option><option value="unwell">unwell</option><option value="pain">pain</option>
        </select></div>
      ${tasks.map((t) => `<div>Outcome for <b>${esc(t.title)}</b>: <input id="ci-task-${t.id}" placeholder="optional, closes the task" style="width:100%"></div>`).join("")}
      <input id="ci-note" placeholder="Optional note (e.g. legs heavy)">
      <button id="ci-submit">Log workout</button>
    </div>`;
  const out = () => document.querySelector("input[name=ci-out]:checked").value;
  const sync = () => {
    $("ci-reason-row").hidden = out() !== "skipped";
    $("ci-done-row").hidden = out() === "skipped";
    $("ci-dur-wrap").hidden = out() !== "shortened";
  };
  document.querySelectorAll("input[name=ci-out]").forEach((r) => r.onchange = sync);
  $("ci-rpe").oninput = (e) => $("ci-rpe-v").textContent = e.target.value;
  $("ci-session").onchange = (e) => { ui.checkinSid = e.target.value; renderCheckin(); };
  $("ci-submit").onclick = () => {
    const o = out();
    const task_outcomes = {};
    tasks.forEach((t) => { const v = $(`ci-task-${t.id}`).value.trim(); if (v) task_outcomes[t.id] = v; });
    api("/api/checkin", {
      session_id: sel, outcome: o, rpe: o === "skipped" ? null : Number($("ci-rpe").value),
      reason: o === "skipped" ? $("ci-reason").value : null, duration: o === "shortened" ? Number($("ci-dur").value) || null : null,
      note: $("ci-note").value, task_outcomes,
    });
  };
}

/* ---------- plan timeline ---------- */
function renderPlan() {
  const p = V.proposal;
  const opt = p && (p.options.find((x) => x.id === ui.option) || p.options[0]);
  const proposed = ui.mode === "proposed" && opt;
  const sessions = proposed ? opt.sessions : V.sessions;
  const changed = new Set(proposed ? opt.changes.map((c) => c.session_id) : []);
  const days = V.days.slice(ui.week * 7, ui.week * 7 + 7);
  const H = (HOUR_END - HOUR_START) * 60 * PX;

  let hours = "";
  for (let h = HOUR_START; h <= HOUR_END; h += 2) hours += `<div style="top:${y(h * 60)}px">${String(h).padStart(2, "0")}:00</div>`;

  const heads = days.map((d) => {
    const ss = sessions.filter((s) => s.date === d.date);
    const live = ss.find((s) => !["dropped", "unplaced"].includes(s.status));
    const gone = ss.filter((s) => s.status === "dropped" && (proposed ? changed.has(s.id) : false));
    return `<div class="dayhead ${d.is_today ? "today" : ""}">
      <div><b>${d.dow}</b> ${d.label}</div>
      <div class="ses">${live ? `${esc(live.label)} ${live.duration}′${live.status !== "planned" ? ` · ${live.status}` : ""}` : "Rest"}</div>
      ${gone.map((g) => `<div class="gone">${esc(g.label)}</div>`).join("")}
    </div>`;
  }).join("");

  const cols = days.map((d) => {
    let html = d.windows.map(([a, b]) => `<div class="blk window" style="top:${y(a)}px;height:${(b - a) * PX}px"></div>`).join("");
    V.events.filter((e) => e.date === d.date).forEach((e) => {
      const a = Math.max(e.start_min, HOUR_START * 60), b = Math.min(e.end_min, HOUR_END * 60);
      if (b <= a) return;
      const tent = e.tentative && e.runner_status !== "busy";
      html += `<div class="blk event ${tent ? "tentative" : ""}" style="top:${y(a)}px;height:${(b - a) * PX}px" title="${esc(e.title)} ${e.start}–${e.end}${e.tentative ? " (tentative" + (e.runner_status ? ", you said " + e.runner_status : "") + ")" : ""}">${esc(e.title)}${tent ? " ?" : ""}</div>`;
    });
    sessions.filter((s) => s.date === d.date && s.start_min !== null && !["dropped", "unplaced"].includes(s.status)).forEach((s) => {
      const b0 = s.start_min - V.rules.buffer_before, b1 = s.start_min + s.duration + V.rules.buffer_after;
      html += `<div class="blk buffer" style="top:${y(b0)}px;height:${(b1 - b0) * PX}px"></div>`;
      const cls = ["ses", `t-${s.type}`, s.status === "completed" || s.status === "shortened" ? "done" : "", s.status === "skipped" ? "skipped" : "", changed.has(s.id) ? "changed" : ""].join(" ");
      html += `<div class="blk ${cls}" style="top:${y(s.start_min)}px;height:${Math.max(s.duration * PX, 14)}px" title="${esc(s.label)} ${s.start}–${hhmm(s.start_min + s.duration)}\n${esc(s.structure)}${s.reason ? "\n\nWhy: " + esc(s.reason) : ""}">${s.status === "completed" ? "✓ " : ""}${esc(s.label)} ${s.start}</div>`;
    });
    return `<div class="daycol ${d.is_past ? "past" : ""}" style="height:${H}px">${html}</div>`;
  }).join("");

  const unplaced = sessions.filter((s) => s.status === "unplaced");
  $("plan-card").innerHTML = `
    <div class="plan-head">
      <h2 style="margin:0">Training plan · week ${ui.week + 1} of 2 <span class="muted" style="text-transform:none;letter-spacing:0">(v${V.plan_version})</span></h2>
      <div class="row">
        <div class="tabs" style="margin:0">
          <button data-week="0" class="${ui.week === 0 ? "on" : ""}">Week 1</button>
          <button data-week="1" class="${ui.week === 1 ? "on" : ""}">Week 2</button>
        </div>
        ${p ? `<div class="tabs" style="margin:0">
          <button data-mode="accepted" class="${ui.mode === "accepted" ? "on" : ""}">Accepted plan</button>
          <button data-mode="proposed" class="${ui.mode === "proposed" ? "on" : ""}">Proposed: ${esc(opt.label)}</button>
        </div>` : ""}
      </div>
    </div>
    ${unplaced.map((s) => `<div class="unplaced">Unplaced: <b>${esc(s.label)} ${s.duration}′</b> (originally ${s.date.slice(5)}). Waiting for a slot that fits; RunFlex rechecks on every calendar change.</div>`).join("")}
    <div class="timeline">
      <div></div>${heads}
      <div class="hours" style="height:${H}px">${hours}</div>${cols}
    </div>
    <div class="legend">
      <span><i style="background:var(--window)"></i>preferred training window</span>
      <span><i style="background:var(--event)"></i>busy</span>
      <span><i style="background:#dcdfd9;border:1px dashed #9aa097"></i>tentative</span>
      <span><i style="background:rgba(0,0,0,.12)"></i>${V.rules.buffer_before}+${V.rules.buffer_after} min buffer</span>
      ${Object.keys(TYPE_LABEL).map((t) => `<span><i class="t-${t}"></i>${TYPE_LABEL[t]}</span>`).join("")}
      ${proposed ? `<span>dashed outline = changed by proposal</span>` : ""}
    </div>`;
  document.querySelectorAll("[data-week]").forEach((b) => b.onclick = () => { ui.week = Number(b.dataset.week); renderPlan(); });
  document.querySelectorAll("[data-mode]").forEach((b) => b.onclick = () => { ui.mode = b.dataset.mode; renderPlan(); });
}

/* ---------- tasks ---------- */
function renderTasks() {
  $("tasks-card").innerHTML = `<h2>Race-prep tasks</h2>` + V.tasks.map((t) => {
    const s = t.session;
    const host = s ? `${esc(s.label)} · ${s.date.slice(5)}${s.start ? " " + s.start : ""}${s.status !== "planned" ? ` (${s.status})` : ""}` : "no session yet";
    const needsOutcome = t.status !== "closed" && s && ["completed", "shortened"].includes(s.status);
    return `<div class="task">
      <div class="row"><span class="pill ${t.status}">${t.status}</span><b>${esc(t.title)}</b></div>
      <div class="small muted">${esc(t.detail)}</div>
      <div class="small">Needs: ${esc(t.needs)} · Linked to: ${host}</div>
      ${t.outcome ? `<div class="small">Outcome: ${esc(t.outcome)}</div>` : ""}
      ${needsOutcome ? `<div class="row small" style="margin-top:4px"><input id="to-${t.id}" placeholder="How did it go?"><button class="small" data-task="${t.id}">Close task</button></div>` : ""}
      ${t.history.length ? `<ul class="history">${t.history.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}
    </div>`;
  }).join("");
  document.querySelectorAll("[data-task]").forEach((b) => b.onclick = () => {
    const v = $(`to-${b.dataset.task}`).value.trim();
    if (v) api("/api/task-outcome", { task_id: b.dataset.task, outcome: v });
  });
}

/* ---------- log ---------- */
function renderLog() {
  $("log-card").innerHTML = `<h2>Agent log</h2><div class="log">${V.log.map((l) => `<div>
    <span class="at">${esc(l.at)}</span> <span class="pill log-kind">${esc(l.kind)}</span><br>${esc(l.text)}</div>`).join("")}</div>`;
}

/* ---------- calendar editor ---------- */
function renderCalendar() {
  const days = V.days.slice(ui.week * 7, ui.week * 7 + 7);
  const dates = new Set(days.map((d) => d.date));
  const evs = V.events.filter((e) => dates.has(e.date) && e.title !== "Lectures");
  $("calendar-card").innerHTML = `
    <h2>Sample calendar · week ${ui.week + 1} <span class="muted" style="text-transform:none;letter-spacing:0">(simulates a calendar sync; weekday lectures 09:00–17:00 hidden)</span></h2>
    ${evs.map((e) => `<div class="ev-row small">
      <span>${e.date.slice(5)}</span><span>${esc(e.title)}${e.tentative ? ` <span class="pill">tentative${e.runner_status ? " · " + e.runner_status : ""}</span>` : ""}</span>
      <input type="time" id="es-${e.id}" value="${e.start}"><input type="time" id="ee-${e.id}" value="${e.end}">
      <button class="ghost small" data-move="${e.id}">Move</button><button class="danger small" data-rm="${e.id}">Remove</button>
    </div>`).join("") || `<p class="muted small">No events this week besides lectures.</p>`}
    <div class="addform small">
      <b>Add event</b>
      <select id="add-date">${days.map((d) => `<option value="${d.date}" ${d.is_today ? "selected" : ""}>${d.dow} ${d.label}</option>`).join("")}</select>
      <input id="add-title" placeholder="Title" value="New meeting">
      <input type="time" id="add-start" value="07:00"><input type="time" id="add-end" value="08:00">
      <label class="inline"><input type="checkbox" id="add-tent"> tentative</label>
      <button class="small" id="add-btn">Add</button>
    </div>`;
  document.querySelectorAll("[data-move]").forEach((b) => b.onclick = () => {
    const id = b.dataset.move;
    api("/api/calendar", { op: "move", event_id: id, start: $(`es-${id}`).value, end: $(`ee-${id}`).value });
  });
  document.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => api("/api/calendar", { op: "remove", event_id: b.dataset.rm }));
  $("add-btn").onclick = () => api("/api/calendar", {
    op: "add", date: $("add-date").value, title: $("add-title").value || "Event",
    start: $("add-start").value, end: $("add-end").value, tentative: $("add-tent").checked,
  });
}

$("next-day").onclick = () => { ui.week = null; api("/api/next-day", {}); };
api("/api/state");
