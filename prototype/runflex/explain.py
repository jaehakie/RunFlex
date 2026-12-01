"""Plain-language text for briefings and proposals.

LLM STAND-IN. Milestone 3 replaces these templates with an LLM call that is
given the already-validated plan, the diff, and the reasons computed by the
planner, so explanations stay grounded in the checked plan.
"""
from __future__ import annotations

from datetime import timedelta
from typing import List

from . import rules
from .models import State
from .slots import blocks, windows_for


def _t(dt) -> str:
    return dt.strftime("%H:%M")


def proposal_summary(trigger: str, changes: List[dict], task_changes: List[dict],
                     questions: list, notes: List[str]) -> str:
    """`trigger` is kept in the signature so an LLM explainer can use it in Milestone 3."""
    parts = []
    if changes:
        n = len(changes)
        parts.append(f"{n} session change{'s' if n > 1 else ''}, all checked against your calendar and training rules.")
    else:
        parts.append("No session needs to change.")
    for tc in task_changes:
        parts.append(f"“{tc['title']}” {tc['what']}.")
    if questions:
        parts.append("One slot overlaps a tentative event, so please confirm it before applying.")
    return " ".join(parts)


def briefing(state: State) -> dict:
    today = state.today
    weeks = (state.goal.race_date - today).days // 7
    s = next((x for x in state.sessions if x.date == today and x.status not in ("dropped", "unplaced")), None)
    open_tasks = [t.title for t in state.tasks if t.status == "open"]
    upcoming = sorted((x for x in state.sessions if x.status == "planned" and x.date > today),
                      key=lambda x: x.date)
    nxt = upcoming[0] if upcoming else None
    out = {
        "date": today.strftime("%A, %B %-d"),
        "weeks_to_race": weeks,
        "race": state.goal.race,
        "open_tasks": open_tasks,
        "pending_proposal": bool(state.proposal and state.proposal.status == "pending"),
        "next": f"{rules.label(nxt.type)} on {nxt.date:%a %b %-d}" if nxt else None,
    }
    if s is None:
        out.update(headline="Rest day", session_id=None, status="rest",
                   why="Rest is part of the plan. It lets the training you have done sink in.",
                   structure="Optional: light stretching or a walk.", when=None, tasks=[])
        return out
    w = rules.WORKOUTS[s.type]
    end = s.end
    ready = s.start - timedelta(minutes=rules.BUFFER_BEFORE)
    done_by = end + timedelta(minutes=rules.BUFFER_AFTER)
    nxt_ev = sorted((e for e in state.events if blocks(e, strict=True) and e.start >= done_by
                     and e.start.date() == today), key=lambda e: e.start)
    win = next(((a, b) for a, b in windows_for(state, today) if a <= ready and done_by <= b), None)
    fit = ""
    if win:
        fit = f" It fits your {_t(win[0])}–{_t(win[1])} training window"
        if nxt_ev:
            fit += f" and finishes before “{nxt_ev[0].title}” at {_t(nxt_ev[0].start)}"
        fit += "."
    tasks = [t.title for t in state.tasks if t.session_id == s.id and t.status != "closed"]
    out.update(
        headline=f"{w['label']} · {s.duration} min",
        session_id=s.id,
        status=s.status,
        when=f"Start {_t(s.start)} · finish by {_t(end)} · ready again by {_t(done_by)}",
        why=w["purpose"] + fit + " " + w["contribution"],
        structure=rules.structure(s.type, s.duration),
        tasks=tasks,
    )
    return out
