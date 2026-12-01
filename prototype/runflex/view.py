"""JSON view model for the demo UI."""
from __future__ import annotations

from datetime import timedelta

from . import rules
from .explain import briefing
from .models import Event, Option, Session, State, Task
from .sample_data import SCENARIOS


def _m(dt) -> int:
    return dt.hour * 60 + dt.minute


def session_json(s: Session, reason: str = "") -> dict:
    return {
        "id": s.id, "date": s.date.isoformat(), "type": s.type, "label": rules.label(s.type),
        "duration": s.duration, "status": s.status,
        "start": s.start.strftime("%H:%M") if s.start else None,
        "start_min": _m(s.start) if s.start else None,
        "structure": rules.structure(s.type, s.duration),
        "purpose": rules.WORKOUTS[s.type]["purpose"],
        "feedback": s.feedback, "reason": reason,
        "hard": s.type in rules.HARD_TYPES,
    }


def event_json(e: Event) -> dict:
    return {"id": e.id, "title": e.title, "date": e.start.date().isoformat(),
            "start": e.start.strftime("%H:%M"), "end": e.end.strftime("%H:%M"),
            "start_min": _m(e.start), "end_min": _m(e.end),
            "tentative": e.tentative, "runner_status": e.runner_status}


def task_json(t: Task, sessions) -> dict:
    host = next((s for s in sessions if s.id == t.session_id), None)
    return {"id": t.id, "title": t.title, "detail": t.detail, "needs": rules.label(t.needs),
            "status": t.status, "outcome": t.outcome, "history": t.history,
            "session": session_json(host) if host else None}


def option_json(o: Option) -> dict:
    return {
        "id": o.id, "label": o.label, "summary": o.summary, "notes": o.notes,
        "changes": o.changes, "task_changes": o.task_changes,
        "questions": [{"id": q.id, "text": q.text, "answer": q.answer} for q in o.questions],
        "checks": o.checks,
        "can_apply": all(c["ok"] for c in o.checks) and all(q.answer == "yes" for q in o.questions),
        "sessions": [session_json(s, o.reasons.get(s.id, "")) for s in o.sessions],
        "tasks": [task_json(t, o.sessions) for t in o.tasks],
    }


def build_view(state: State, scenario_id: str) -> dict:
    days = []
    d = state.horizon_end - timedelta(days=13)
    while d <= state.horizon_end:
        days.append({
            "date": d.isoformat(), "dow": d.strftime("%a"), "label": d.strftime("%b %-d"),
            "is_today": d == state.today, "is_past": d < state.today,
            "windows": state.windows.get(d.weekday(), []),
        })
        d += timedelta(days=1)
    p = state.proposal
    return {
        "now": state.now.strftime("%a %b %-d, %H:%M"),
        "now_iso": state.now.isoformat(),
        "today": state.today.isoformat(),
        "timezone": state.timezone,
        "goal": {"race": state.goal.race, "date": state.goal.race_date.strftime("%b %-d, %Y"),
                 "target": state.goal.target},
        "plan_version": state.plan_version,
        "briefing": briefing(state),
        "days": days,
        "events": [event_json(e) for e in sorted(state.events, key=lambda e: e.start)],
        "sessions": [session_json(s) for s in state.sessions],
        "tasks": [task_json(t, state.sessions) for t in state.tasks],
        "proposal": None if p is None else {
            "id": p.id, "trigger": p.trigger, "status": p.status,
            "options": [option_json(o) for o in p.options],
        },
        "checkin_candidates": [session_json(s) for s in sorted(state.sessions, key=lambda s: s.date)
                               if s.status == "planned" and s.date <= state.today],
        "log": list(reversed(state.log[-60:])),
        "scenario": scenario_id,
        "scenarios": [{"id": s["id"], "title": s["title"], "description": s["description"],
                       "steps": [{"id": st["id"], "label": st["label"]} for st in s["steps"]]}
                      for s in SCENARIOS],
        "rules": {"buffer_before": rules.BUFFER_BEFORE, "buffer_after": rules.BUFFER_AFTER},
    }
