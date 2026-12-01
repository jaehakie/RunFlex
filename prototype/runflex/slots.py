"""Time math: usable training slots from preferred windows minus busy calendar blocks."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import List, Optional, Tuple

from .models import Event, Session, State
from .rules import BUFFER_AFTER, BUFFER_BEFORE

Interval = Tuple[datetime, datetime]


def _at(d: date, minute: int) -> datetime:
    return datetime.combine(d, time(0, 0)) + timedelta(minutes=minute)


def minutes(td: timedelta) -> int:
    return int(td.total_seconds() // 60)


def windows_for(state: State, d: date) -> List[Interval]:
    return [(_at(d, s), _at(d, e)) for s, e in state.windows.get(d.weekday(), [])]


def blocks(ev: Event, strict: bool) -> bool:
    """Does this event block running? strict=True treats unanswered tentative events as busy."""
    if not ev.tentative or ev.runner_status == "busy":
        return True
    if ev.runner_status == "free":
        return False
    return strict


def is_uncertain(ev: Event) -> bool:
    return ev.tentative and ev.runner_status is None


def _subtract(intervals: List[Interval], cut: List[Interval]) -> List[Interval]:
    out = list(intervals)
    for cs, ce in cut:
        nxt = []
        for s, e in out:
            if ce <= s or cs >= e:
                nxt.append((s, e))
                continue
            if cs > s:
                nxt.append((s, cs))
            if ce < e:
                nxt.append((ce, e))
        out = nxt
    return [(s, e) for s, e in out if e > s]


def free_intervals(state: State, d: date, strict: bool = True) -> List[Interval]:
    if d < state.today:
        return []
    ivs = windows_for(state, d)
    if d == state.today:
        ivs = [(max(s, state.now), e) for s, e in ivs if e > state.now]
    busy = [(ev.start, ev.end) for ev in state.events if blocks(ev, strict)]
    return _subtract(ivs, busy)


def _find_start(ivs: List[Interval], duration: int, preferred: Optional[datetime]) -> Optional[datetime]:
    need = timedelta(minutes=BUFFER_BEFORE + duration + BUFFER_AFTER)
    best, best_dist = None, None
    for s, e in ivs:
        if e - s < need:
            continue
        lo = s + timedelta(minutes=BUFFER_BEFORE)
        hi = e - timedelta(minutes=BUFFER_AFTER + duration)
        if preferred is None:
            cand, dist = lo, timedelta(0)
        else:
            pref = datetime.combine(lo.date(), preferred.time())
            cand = min(max(pref, lo), hi)
            dist = abs(cand - pref)
        if best is None or dist < best_dist:
            best, best_dist = cand, dist
    return best


def occupied(start: datetime, duration: int) -> Interval:
    return (start - timedelta(minutes=BUFFER_BEFORE),
            start + timedelta(minutes=duration + BUFFER_AFTER))


def overlapping(state: State, iv: Interval, pred) -> List[Event]:
    s, e = iv
    return [ev for ev in state.events if pred(ev) and ev.start < e and ev.end > s]


def place(state: State, d: date, duration: int, preferred: Optional[datetime] = None):
    """Find a start time on day d. Returns (start, uncertain_events) or (None, [])."""
    start = _find_start(free_intervals(state, d, strict=True), duration, preferred)
    if start:
        return start, []
    start = _find_start(free_intervals(state, d, strict=False), duration, preferred)
    if start:
        return start, overlapping(state, occupied(start, duration), is_uncertain)
    return None, []


def longest_free(state: State, d: date) -> Optional[Interval]:
    ivs = free_intervals(state, d, strict=True)
    if not ivs:
        return None
    return max(ivs, key=lambda iv: iv[1] - iv[0])


def session_fit(state: State, s: Session):
    """Check a placed session. Returns (ok, blocking_events, uncertain_events, inside_window)."""
    occ = occupied(s.start, s.duration)
    inside = any(ws <= occ[0] and occ[1] <= we for ws, we in windows_for(state, s.date))
    blockers = overlapping(state, occ, lambda ev: blocks(ev, strict=False))
    uncertain = overlapping(state, occ, is_uncertain)
    return inside and not blockers, blockers, uncertain, inside
