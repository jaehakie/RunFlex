"""Deterministic planning: find sessions a change affects, then build a draft plan.

The planner works on a copy of the accepted plan. Nothing here mutates State.
"""
from __future__ import annotations

import copy
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Dict, List, Optional

from . import rules
from .models import Session, State, Task
from .rules import HARD_TYPES, label
from .slots import longest_free, minutes, place, session_fit


@dataclass
class Context:
    """Extra instructions from the trigger, e.g. workout feedback."""
    downgrade: Dict[str, str] = field(default_factory=dict)  # session_id -> reason
    makeup: Dict[str, str] = field(default_factory=dict)     # skipped session_id -> reason


def _t(dt) -> str:
    return dt.strftime("%H:%M")


def _day(d: date) -> str:
    return d.strftime("%a %b %-d")


def describe_blockers(blockers) -> str:
    if not blockers:
        return "it no longer fits your training window"
    ev = blockers[0]
    return f"it overlaps “{ev.title}” ({_t(ev.start)}–{_t(ev.end)})"


class Draft:
    def __init__(self, state: State, allow_replace: bool = False):
        self.state = state
        self.sessions: List[Session] = copy.deepcopy(state.sessions)
        self.tasks: List[Task] = copy.deepcopy(state.tasks)
        self.allow_replace = allow_replace
        self.reasons: Dict[str, str] = {}
        self.notes: List[str] = []
        self.key_unresolved = False

    # --- lookups -------------------------------------------------------
    @property
    def today(self) -> date:
        return self.state.today

    def get(self, sid: str) -> Optional[Session]:
        return next((s for s in self.sessions if s.id == sid), None)

    def on_day(self, d: date, statuses=("planned",), exclude=()) -> List[Session]:
        return [s for s in self.sessions
                if s.date == d and s.status in statuses and s.id not in exclude]

    def is_future(self, s: Session) -> bool:
        if s.date > self.today:
            return True
        return s.date == self.today and s.start is not None and s.start >= self.state.now

    def new_id(self, base: str) -> str:
        ids = {s.id for s in self.sessions}
        cand, n = base, 2
        while cand in ids:
            cand, n = f"{base}-{n}", n + 1
        return cand

    # --- task bookkeeping -------------------------------------------------
    def release_tasks(self, s: Session, why: str):
        for t in self.tasks:
            if t.session_id == s.id and t.status != "closed":
                t.session_id = None
                t.status = "open"
                t.history.append(f"Released from {label(s.type).lower()} on {_day(s.date)}: {why}")

    def attach_open_tasks(self):
        for t in self.tasks:
            if t.status == "closed":
                continue
            host = self.get(t.session_id) if t.session_id else None
            if host and host.status == "unplaced":
                t.status = "open"
                continue
            if host and host.status in ("planned", "completed", "shortened"):
                t.status = "scheduled"
                continue
            if host and host.status == "dropped":
                t.history.append(f"Its {label(host.type).lower()} on {_day(host.date)} was dropped")
                t.session_id = None
            cands = sorted(
                (s for s in self.sessions
                 if s.status == "planned" and s.type == t.needs and self.is_future(s)),
                key=lambda s: (s.date, s.start))
            if cands:
                t.session_id = cands[0].id
                t.status = "scheduled"
                t.history.append(f"Carried to {label(t.needs).lower()} on {_day(cands[0].date)}")
            else:
                t.session_id = None
                t.status = "open"

    # --- planning moves ---------------------------------------------------
    def affected(self):
        out = []
        for s in sorted(self.sessions, key=lambda s: (s.date, s.start)):
            if s.status != "planned" or not self.is_future(s):
                continue
            ok, blockers, _unc, _inside = session_fit(self.state, s)
            if not ok:
                out.append((s, describe_blockers(blockers)))
        return out

    def resolve(self, s: Session, cause: str):
        """A planned session no longer fits. Re-time, relocate, shorten, or drop it."""
        start, _ = place(self.state, s.date, s.duration, s.start)
        if start:
            s.start = start
            self.reasons[s.id] = f"Moved to {_t(start)} the same day because {cause}."
            return
        if s.type in HARD_TYPES:
            old_day, old_start = s.date, s.start
            if not self.relocate(s, cause):
                self.give_up(s, cause)
            self.fill_fallback(old_day, old_start, s)
        else:
            self.shorten_or_rest(s, cause)

    def relocate(self, s: Session, cause: str, revisit: bool = False) -> bool:
        orig = s.date
        days = []
        d = self.today
        while d <= self.state.horizon_end:
            if d != orig or revisit:
                days.append(d)
            d += timedelta(days=1)
        days.sort(key=lambda d: (abs((d - orig).days), -(d - orig).days))
        passes = [False, True] if self.allow_replace else [False]
        for allow_victim in passes:
            for d in days:
                if self.try_place_on(s, d, cause, allow_victim, revisit):
                    return True
        return False

    def try_place_on(self, s: Session, d: date, cause: str, allow_victim: bool, revisit: bool) -> bool:
        if self.on_day(d, statuses=("completed", "shortened")):
            return False
        existing = self.on_day(d, exclude=(s.id,))
        victim = existing[0] if existing else None
        if victim and victim.type in HARD_TYPES:
            if not (allow_victim and rules.PRIORITY[victim.type] < rules.PRIORITY[s.type]):
                return False
        elif allow_victim:
            return False  # second pass only considers replacing hard sessions
        ignore = {s.id} | ({victim.id} if victim else set())
        if rules.placement_conflicts(self.sessions, s.type, d, ignore):
            return False
        start, _unc = place(self.state, d, s.duration, s.start)
        if not start:
            return False
        what = label(s.type)
        if victim:
            victim.status = "dropped"
            if victim.type in HARD_TYPES:
                self.reasons[victim.id] = (
                    f"Replaced by the {what.lower()}: {what.lower()} has priority this week, "
                    f"so {label(victim.type).lower()} is dropped.")
            else:
                self.reasons[victim.id] = f"Replaced by the {what.lower()} moved to {_day(d)}."
        old_day = s.date
        s.date, s.start, s.status = d, start, "planned"
        if revisit:
            self.reasons[s.id] = f"A slot opened up: {_day(d)} {_t(start)} now fits the {what.lower()}."
        else:
            self.reasons[s.id] = (
                f"Moved from {_day(old_day)} to {_day(d)} {_t(start)} because {cause}; "
                f"that day has room and keeps hard days apart.")
        return True

    def give_up(self, s: Session, cause: str):
        """No valid slot for a key session."""
        self.key_unresolved = True
        later = [x for x in self.sessions
                 if x.id != s.id and x.type == s.type and x.status == "planned" and x.date > s.date]
        what = label(s.type).lower()
        if later:
            s.status = "dropped"
            self.reasons[s.id] = (
                f"No slot fits a {s.duration}-min {what} without back-to-back hard days "
                f"({cause}). Dropped this week; the next one is {_day(later[0].date)}.")
            self.release_tasks(s, "session dropped")
        else:
            s.status = "unplaced"
            self.reasons[s.id] = (
                f"No slot fits a {s.duration}-min {what} ({cause}). Kept as unplaced; "
                f"RunFlex will look again when your calendar changes.")

    def fill_fallback(self, d: date, old_start, displaced: Session):
        """The day a key session left: fit an easy run into what remains, or rest."""
        if d < self.today or self.on_day(d):
            return
        iv = longest_free(self.state, d)
        avail = minutes(iv[1] - iv[0]) - rules.BUFFER_TOTAL if iv else 0
        if avail >= rules.MIN_EASY:
            dur = min(avail, rules.MAX_FALLBACK_EASY)
            start = iv[0] + timedelta(minutes=rules.BUFFER_BEFORE)
            new = Session(id=self.new_id(f"{displaced.id}-easy"), date=d, type="easy",
                          duration=dur, start=start)
            self.sessions.append(new)
            free = minutes(iv[1] - iv[0])
            self.reasons[new.id] = (
                f"{free} free minutes ({_t(iv[0])}–{_t(iv[1])}): a {dur}-min easy run plus a "
                f"{rules.BUFFER_TOTAL}-min buffer fits and keeps your routine going.")
        else:
            self.notes.append(f"{_day(d)}: rest day. No free window is long enough for a run.")

    def shorten_or_rest(self, s: Session, cause: str):
        iv = longest_free(self.state, s.date)
        avail = minutes(iv[1] - iv[0]) - rules.BUFFER_TOTAL if iv else 0
        if avail >= rules.MIN_EASY:
            s.duration = min(s.duration, avail)
            s.start = iv[0] + timedelta(minutes=rules.BUFFER_BEFORE)
            self.reasons[s.id] = (
                f"Shortened to {s.duration} min at {_t(s.start)} because {cause}; "
                f"that is the longest run that still leaves your buffer.")
        else:
            s.status = "dropped"
            self.reasons[s.id] = f"Rest instead: {cause}, and no other window is long enough."
            self.release_tasks(s, "session dropped")

    def downgrade(self, sid: str, why: str):
        s = self.get(sid)
        if not s or s.status != "planned":
            return
        old = label(s.type).lower()
        s.type = "easy"
        s.duration = min(rules.DOWNGRADE_EASY, s.duration)
        self.reasons[s.id] = f"Changed from {old} to a {s.duration}-min easy run: {why}"
        self.release_tasks(s, "session changed to an easy run")

    def makeup(self, sid: str, why: str):
        orig = self.get(sid)
        if not orig:
            return
        m = Session(id=self.new_id(f"{sid}-makeup"), date=orig.date, type=orig.type,
                    duration=orig.duration, start=orig.start)
        self.sessions.append(m)
        if self.relocate(m, why):
            self.reasons[m.id] = (
                f"Make-up {label(m.type).lower()} for the one you missed ({why}). "
                f"{_day(m.date)} {_t(m.start)} is free and keeps hard days apart.")
        else:
            self.sessions.remove(m)
            self.key_unresolved = True
            self.notes.append(
                f"No make-up {label(orig.type).lower()} fits this week without back-to-back hard days.")


def build_draft(state: State, ctx: Optional[Context] = None, allow_replace: bool = False) -> Draft:
    ctx = ctx or Context()
    dr = Draft(state, allow_replace=allow_replace)
    for sid, why in ctx.downgrade.items():
        dr.downgrade(sid, why)
    for sid, why in ctx.makeup.items():
        dr.makeup(sid, why)
    for s, cause in dr.affected():
        dr.resolve(s, cause)
    for s in [x for x in dr.sessions if x.status == "unplaced"]:
        dr.relocate(s, "a slot opened", revisit=True)
    dr.attach_open_tasks()
    return dr


def next_hard_within(state: State, after: date, days: int) -> Optional[Session]:
    cands = sorted((s for s in state.sessions
                    if s.status == "planned" and s.type in HARD_TYPES
                    and after < s.date <= after + timedelta(days=days)),
                   key=lambda s: s.date)
    return cands[0] if cands else None
