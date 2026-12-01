"""The coaching agent loop: triggers -> deterministic plan -> validated proposal -> runner decision."""
from __future__ import annotations

import copy
from datetime import date, datetime, time, timedelta
from typing import List, Optional

from . import rules
from .explain import briefing, proposal_summary
from .models import Event, Option, Proposal, Question, Session, State
from .planner import Context, Draft, build_draft, next_hard_within
from .rules import HARD_TYPES, label
from .slots import occupied, session_fit
from .validate import check_plan


class CoachError(Exception):
    pass


def _t(dt) -> str:
    return dt.strftime("%H:%M")


def _day(d: date) -> str:
    return d.strftime("%a %b %-d")


def snap(s: Optional[Session]) -> Optional[dict]:
    if s is None:
        return None
    return {"date": s.date.isoformat(), "day": _day(s.date), "type": s.type,
            "duration": s.duration, "start": _t(s.start) if s.start else None, "status": s.status}


def _kind(b: dict, a: dict) -> str:
    if a["status"] == "dropped":
        return "dropped"
    if a["status"] == "unplaced":
        return "unplaced"
    if b["status"] == "unplaced":
        return "placed"
    if b["date"] != a["date"]:
        return "moved"
    if b["type"] != a["type"]:
        return "changed"
    if b["duration"] != a["duration"]:
        return "shortened" if a["duration"] < b["duration"] else "lengthened"
    return "retimed"


def diff_sessions(before: List[Session], after: List[Session], reasons: dict) -> List[dict]:
    bmap = {s.id: s for s in before}
    out = []
    for a in after:
        b = bmap.get(a.id)
        sa, sb = snap(a), snap(b)
        if b is None:
            if a.status == "planned":
                out.append({"session_id": a.id, "kind": "added", "before": None, "after": sa,
                            "reason": reasons.get(a.id, "")})
            continue
        if sa == sb:
            continue
        out.append({"session_id": a.id, "kind": _kind(sb, sa), "before": sb, "after": sa,
                    "reason": reasons.get(a.id, "")})
    out.sort(key=lambda c: (min(x["date"] for x in (c["before"], c["after"]) if x), c["session_id"]))
    return out


def diff_tasks(state: State, sessions: List[Session], tasks) -> List[dict]:
    smap = {s.id: s for s in sessions}
    old = {t.id: t for t in state.tasks}
    out = []
    before_hosts = {s.id: s for s in state.sessions}
    for t in tasks:
        o = old.get(t.id)
        host = smap.get(t.session_id) if t.session_id else None
        prev = before_hosts.get(o.session_id) if o and o.session_id else None
        same_host_day = (host.date if host else None) == (prev.date if prev else None)
        if o and (o.session_id, o.status) == (t.session_id, t.status) and same_host_day:
            continue
        if t.status == "open":
            what = "stays open: no slot fits yet, RunFlex will revisit it"
        elif host:
            what = f"moves with the {label(host.type).lower()} to {_day(host.date)}"
        else:
            what = f"status {t.status}"
        out.append({"task_id": t.id, "title": t.title, "what": what, "status": t.status})
    return out


def signature(p: Proposal) -> tuple:
    return tuple(_opt_sig(o) for o in p.options)


def _opt_sig(o: Option) -> tuple:
    return (tuple((c["session_id"], c["kind"], tuple(sorted((c["after"] or {}).items())))
                  for c in o.changes),
            tuple((t["task_id"], t["status"], t["what"]) for t in o.task_changes))


class Coach:
    def __init__(self, state: State):
        self.state = state

    # --- logging ----------------------------------------------------------
    def log(self, kind: str, text: str):
        self.state.log.append({"at": self.state.now.strftime("%a %b %-d %H:%M"), "kind": kind, "text": text})

    # --- options ----------------------------------------------------------
    def _questions(self, sessions, changes) -> List[Question]:
        st = self.state
        touched = {c["session_id"] for c in changes if c["after"] and c["after"]["status"] == "planned"}
        qs = []
        for s in sessions:
            if s.id not in touched or s.start is None:
                continue
            _ok, _b, unc, _in = session_fit(st, s)
            for ev in unc:
                o_s, o_e = occupied(s.start, s.duration)
                qs.append(Question(
                    id=f"q-{s.id}-{ev.id}", event_id=ev.id, session_id=s.id,
                    text=(f"The {label(s.type).lower()} on {_day(s.date)} needs {_t(o_s)}–{_t(o_e)} "
                          f"including buffer, which overlaps the tentative “{ev.title}” "
                          f"({_t(ev.start)}–{_t(ev.end)}). Is that time free for you?")))
        return qs

    def _refresh_option(self, opt: Option, trigger: str):
        st = self.state
        opt.changes = diff_sessions(st.sessions, opt.sessions, opt.reasons)
        opt.task_changes = diff_tasks(st, opt.sessions, opt.tasks)
        answered = {q.id: q.answer for q in opt.questions}
        opt.questions = self._questions(opt.sessions, opt.changes)
        for q in opt.questions:
            q.answer = answered.get(q.id)
        opt.checks = check_plan(st, opt.sessions, opt.tasks)
        opt.summary = proposal_summary(trigger, opt.changes, opt.task_changes, opt.questions, opt.notes)

    def _option(self, dr: Draft, oid: str, olabel: str, trigger: str) -> Option:
        opt = Option(id=oid, label=olabel, sessions=dr.sessions, tasks=dr.tasks,
                     reasons=dr.reasons, notes=dr.notes)
        self._refresh_option(opt, trigger)
        return opt

    def _alt_label(self, a: Option, b: Option) -> str:
        a_sig = {(c["session_id"], c["kind"]) for c in a.changes}
        moved = [c for c in b.changes if (c["session_id"], c["kind"]) not in a_sig
                 and c["kind"] in ("moved", "placed", "added")]
        dropped = [c for c in b.changes if c["kind"] == "dropped" and c["before"]["type"] in HARD_TYPES
                   and (c["session_id"], c["kind"]) not in a_sig]
        if moved:
            m = moved[0]["after"]
            text = f"Trade-off: {label(m['type']).lower()} on {m['day']}"
            if dropped:
                text += f", drop {label(dropped[0]['before']['type']).lower()}"
            return text
        return "Trade-off"

    def _propose(self, trigger: str, ctx: Optional[Context]) -> Optional[Proposal]:
        st = self.state
        a = build_draft(st, ctx, allow_replace=False)
        opt_a = self._option(a, "a", "Recommended", trigger)
        options = [opt_a]
        if a.key_unresolved:
            b = build_draft(st, ctx, allow_replace=True)
            opt_b = self._option(b, "b", "Trade-off", trigger)
            if opt_b.changes and _opt_sig(opt_b) != _opt_sig(opt_a):
                opt_b.label = self._alt_label(opt_a, opt_b)
                options.append(opt_b)
        if not any(o.changes or o.task_changes for o in options):
            for n in a.notes:
                self.log("decision", n)
            return None
        if not opt_a.changes and not opt_a.task_changes:
            opt_a.label = "Keep the plan"
        return Proposal(id=st.next_id("p"), trigger=trigger, created_at=st.now,
                        plan_version=st.plan_version, calendar_version=st.calendar_version,
                        options=options)

    def evaluate(self, trigger: str, ctx: Optional[Context] = None):
        st = self.state
        new = self._propose(trigger, ctx)
        old = st.proposal if st.proposal and st.proposal.status == "pending" else None
        if new and old and signature(new) == signature(old):
            old.plan_version, old.calendar_version = st.plan_version, st.calendar_version
            self.log("noalert", "The pending proposal still fits this change. No duplicate alert.")
            return
        if old:
            old.status = "superseded"
            st.past_proposals.append(old)
            st.proposal = None
            self.log("superseded", f"Proposal {old.id} is outdated after this change and was replaced.")
        if new is None:
            self.log("noalert", "The accepted plan is still valid. No alert sent.")
            return
        if signature(new) in st.dismissed_signatures:
            self.log("noalert", "Same proposal as one you dismissed. Not alerting again.")
            return
        st.proposal = new
        self.log("proposal", f"Proposal {new.id}: {new.options[0].summary}")

    # --- triggers ---------------------------------------------------------
    def change_calendar(self, change: dict):
        trigger = "Calendar change: " + self._apply_calendar_op(change)
        self.state.calendar_version += 1
        self.log("trigger", trigger)
        self.evaluate(trigger)

    def change_calendar_batch(self, changes: List[dict], title: str):
        """Several edits that arrive together (one calendar sync) -> one evaluation."""
        descs = [self._apply_calendar_op(c) for c in changes]
        self.state.calendar_version += 1
        trigger = f"Calendar change: {title}"
        self.log("trigger", trigger + " (" + "; ".join(descs) + ")")
        self.evaluate(trigger)

    def _apply_calendar_op(self, change: dict) -> str:
        st = self.state
        op = change["op"]
        if op == "add":
            d = date.fromisoformat(change["date"])
            ev = Event(id=change.get("id") or st.next_id("ev"), title=change["title"],
                       start=_combine(d, change["start"]), end=_combine(d, change["end"]),
                       tentative=bool(change.get("tentative")))
            if ev.end <= ev.start:
                raise CoachError("Event must end after it starts")
            st.events.append(ev)
            desc = f"“{ev.title}” added {_day(d)} {_t(ev.start)}–{_t(ev.end)}"
            if ev.tentative:
                desc += " (tentative)"
        elif op == "move":
            ev = st.event(change["event_id"])
            if ev is None:
                raise CoachError("Unknown event")
            d = date.fromisoformat(change["date"]) if change.get("date") else ev.start.date()
            start, end = _combine(d, change["start"]), _combine(d, change["end"])
            if end <= start:
                raise CoachError("Event must end after it starts")
            ev.start, ev.end = start, end
            desc = f"“{ev.title}” moved to {_day(d)} {_t(ev.start)}–{_t(ev.end)}"
        elif op == "remove":
            ev = st.event(change["event_id"])
            if ev is None:
                raise CoachError("Unknown event")
            st.events.remove(ev)
            desc = f"“{ev.title}” cancelled"
        else:
            raise CoachError(f"Unknown calendar op {op}")
        return desc

    def next_day(self):
        st = self.state
        st.now = datetime.combine(st.today + timedelta(days=1), time(6, 0))
        b = briefing(st)
        self.log("trigger", f"Daily briefing: {b['headline']}")
        self.evaluate("Daily briefing")

    def checkin(self, session_id: str, outcome: str, rpe: Optional[int] = None, note: str = "",
                reason: Optional[str] = None, duration: Optional[int] = None,
                task_outcomes: Optional[dict] = None):
        st = self.state
        s = st.session(session_id)
        if s is None or s.status != "planned" or s.date > st.today:
            raise CoachError("Only planned sessions from today or earlier can be checked in")
        if outcome not in ("completed", "shortened", "skipped"):
            raise CoachError("Outcome must be completed, shortened or skipped")
        s.status = outcome
        s.feedback = {"rpe": rpe, "note": note, "reason": reason}
        if outcome == "shortened" and duration:
            s.duration = int(duration)
        what = label(s.type)
        for t in st.tasks:
            if t.session_id != s.id or t.status == "closed":
                continue
            if outcome == "skipped":
                t.session_id, t.status = None, "open"
                t.history.append(f"{what} on {_day(s.date)} skipped")
            elif task_outcomes and task_outcomes.get(t.id):
                t.status, t.outcome = "closed", task_outcomes[t.id]
                t.history.append(f"Closed after {what.lower()} on {_day(s.date)}")
        st.plan_version += 1
        fb = f"{what} {outcome}" + (f", effort {rpe}/10" if rpe else "") + (f" ({reason})" if reason else "")
        trigger = f"Workout check-in: {fb}"
        self.log("trigger", trigger)

        ctx = Context()
        lo, hi = rules.WORKOUTS[s.type]["rpe"]
        nh = next_hard_within(st, s.date, rules.DOWNGRADE_LOOKAHEAD_DAYS)
        if outcome == "skipped" and reason in rules.SCHEDULE_REASONS:
            if s.type in HARD_TYPES:
                ctx.makeup[s.id] = f"missed because of {reason}"
                self.log("decision", f"Missed a key session because of {reason}. Your legs are fresh, "
                                     "so look for a make-up slot.")
            else:
                self.log("decision", f"Missed an easy run because of {reason}. No make-up needed; "
                                     "you are fresh for the next workout, so the plan stays.")
        elif outcome == "skipped" and reason in rules.BODY_REASONS:
            if nh:
                ctx.downgrade[nh.id] = f"you skipped {_day(s.date)} because you felt {reason}. Recover first."
            self.log("decision", f"Skipped because of {reason}: prioritise recovery, no make-up.")
        elif rpe is not None and rpe >= hi + 2:
            if nh:
                ctx.downgrade[nh.id] = (f"you rated the {what.lower()} {rpe}/10 (target {lo}–{hi}). "
                                        "Back off before the next hard session.")
            self.log("decision", f"Effort {rpe}/10 is well above the {lo}–{hi} target: "
                                 "treat it as a fatigue signal.")
        else:
            self.log("decision", "Feedback is in line with the plan.")
        self.evaluate(trigger, ctx)

    def record_task_outcome(self, task_id: str, outcome: str):
        t = next((t for t in self.state.tasks if t.id == task_id), None)
        if t is None:
            raise CoachError("Unknown task")
        host = self.state.session(t.session_id) if t.session_id else None
        if not host or host.status not in ("completed", "shortened"):
            raise CoachError("Record an outcome after the session it belongs to is done")
        t.status, t.outcome = "closed", outcome
        t.history.append("Outcome recorded")
        self.log("task", f"“{t.title}” closed: {outcome}")

    # --- runner decisions ---------------------------------------------------
    def _pending(self, pid: str) -> Proposal:
        p = self.state.proposal
        if p is None or p.id != pid or p.status != "pending":
            raise CoachError("That proposal is no longer pending")
        return p

    def _opt(self, p: Proposal, oid: str) -> Option:
        o = next((o for o in p.options if o.id == oid), None)
        if o is None:
            raise CoachError("Unknown option")
        return o

    def answer(self, pid: str, qid: str, answer: str):
        st = self.state
        p = self._pending(pid)
        qs = [q for o in p.options for q in o.questions if q.id == qid]
        if not qs:
            raise CoachError("Unknown question")
        ev = st.event(qs[0].event_id)
        if answer == "yes":
            for o in p.options:
                for q in o.questions:
                    if q.event_id == ev.id:
                        q.answer = "yes"
            self.log("answer", f"You confirmed “{ev.title}” leaves the time free.")
            return
        ev.runner_status = "busy"
        st.calendar_version += 1
        trigger = f"You said “{ev.title}” is happening"
        self.log("answer", trigger)
        self.evaluate(trigger)

    def edit(self, pid: str, oid: str, session_id: str, start: Optional[str] = None,
             duration: Optional[int] = None, rest: bool = False):
        p = self._pending(pid)
        o = self._opt(p, oid)
        s = next((x for x in o.sessions if x.id == session_id), None)
        if s is None or s.status != "planned":
            raise CoachError("Only planned sessions can be edited")
        if rest:
            s.status = "dropped"
            o.reasons[s.id] = "You chose to rest instead."
            dr = Draft(self.state)
            dr.sessions, dr.tasks = o.sessions, o.tasks
            dr.release_tasks(s, "you chose to rest")
            dr.attach_open_tasks()
        else:
            if start:
                s.start = _combine(s.date, start)
            if duration:
                s.duration = int(duration)
            o.reasons[s.id] = (o.reasons.get(s.id, "") + " Edited by you.").strip()
        if not o.label.endswith("(edited)"):
            o.label += " (edited)"
        self._refresh_option(o, p.trigger)

    def apply(self, pid: str, oid: str):
        st = self.state
        p = self._pending(pid)
        if p.plan_version != st.plan_version or p.calendar_version != st.calendar_version:
            raise CoachError("This proposal is outdated; a newer change needs a new proposal")
        o = self._opt(p, oid)
        if any(q.answer != "yes" for q in o.questions):
            raise CoachError("Answer the open question before applying")
        failed = [c["name"] for c in o.checks if not c["ok"]]
        if failed:
            raise CoachError("Plan fails checks: " + ", ".join(failed))
        for q in o.questions:
            ev = st.event(q.event_id)
            if ev:
                ev.runner_status = "free"
        st.sessions = copy.deepcopy(o.sessions)
        st.tasks = copy.deepcopy(o.tasks)
        st.plan_version += 1
        p.status = "applied"
        st.past_proposals.append(p)
        st.proposal = None
        self.log("apply", f"You applied “{o.label}” from proposal {p.id}. Plan version {st.plan_version}.")

    def dismiss(self, pid: str):
        st = self.state
        p = self._pending(pid)
        p.status = "dismissed"
        st.dismissed_signatures.append(signature(p))
        st.past_proposals.append(p)
        st.proposal = None
        self.log("dismiss", f"You dismissed proposal {p.id}. The accepted plan is unchanged.")


def _combine(d: date, hhmm: str) -> datetime:
    h, m = (int(x) for x in hhmm.split(":"))
    return datetime.combine(d, time(h, m))
