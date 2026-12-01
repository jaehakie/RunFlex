"""Checks every proposed plan must pass before it is shown or applied."""
from __future__ import annotations

from collections import Counter
from typing import List

from . import rules
from .models import Session, State, Task
from .slots import session_fit


def _future(state: State, s: Session) -> bool:
    if s.status != "planned" or s.start is None:
        return False
    return s.date > state.today or (s.date == state.today and s.start >= state.now)


def check_plan(state: State, sessions: List[Session], tasks: List[Task]) -> List[dict]:
    checks = []

    bad = []
    for s in sessions:
        if not _future(state, s):
            continue
        ok, blockers, _unc, inside = session_fit(state, s)
        if not ok:
            why = f"overlaps {blockers[0].title}" if blockers else "outside training window"
            bad.append(f"{rules.label(s.type)} {s.date:%a %d}: {why}")
    checks.append({"name": f"Fits free time with {rules.BUFFER_TOTAL}-min buffer",
                   "ok": not bad, "detail": "; ".join(bad)})

    per_day = Counter(s.date for s in sessions if rules.is_load(s))
    multi = [f"{d:%a %d}" for d, n in per_day.items() if n > 1]
    checks.append({"name": "One session per day", "ok": not multi, "detail": ", ".join(multi)})

    conflicts = []
    for s in sessions:
        if s.status == "planned" and s.type in rules.HARD_TYPES:
            for c in rules.placement_conflicts(sessions, s.type, s.date, ignore_ids={s.id}):
                conflicts.append(f"{rules.label(s.type)} {s.date:%a %d}: {c}")
    checks.append({"name": "Hard days separated; long runs spaced",
                   "ok": not conflicts, "detail": "; ".join(sorted(set(conflicts)))})

    accepted = {s.id: s for s in state.sessions}
    changed_done = []
    for sid, old in accepted.items():
        if old.status in ("completed", "shortened", "skipped"):
            new = next((x for x in sessions if x.id == sid), None)
            if new is None or (new.status, new.date, new.start, new.duration, new.type) != \
                    (old.status, old.date, old.start, old.duration, old.type):
                changed_done.append(sid)
    checks.append({"name": "Completed sessions preserved", "ok": not changed_done,
                   "detail": ", ".join(changed_done)})

    by_id = {s.id: s for s in sessions}
    lost = []
    for t in tasks:
        if t.status == "closed":
            continue
        host = by_id.get(t.session_id) if t.session_id else None
        if t.status == "scheduled" and (host is None or host.status not in ("planned", "completed", "shortened")):
            lost.append(t.title)
    checks.append({"name": "Race-prep tasks still tracked", "ok": not lost, "detail": ", ".join(lost)})
    return checks
