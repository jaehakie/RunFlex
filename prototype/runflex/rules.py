"""Scheduling and training rules.

PLACEHOLDER VALUES. These are prototype inputs chosen to exercise the planner,
not coaching advice. plan.md says to review coaching sources before choosing
default workout and progression rules; replace these when that review is done.
"""
from __future__ import annotations

from datetime import date
from typing import Iterable, List

BUFFER_BEFORE = 5   # minutes to get ready before a run
BUFFER_AFTER = 10   # minutes to cool down / clean up after
BUFFER_TOTAL = BUFFER_BEFORE + BUFFER_AFTER

MIN_EASY = 20            # shortest easy run worth suggesting
MAX_FALLBACK_EASY = 40   # cap for an easy run that replaces a displaced session
DOWNGRADE_EASY = 30      # length of an easy run that replaces a hard session after fatigue
MIN_DAYS_BETWEEN_LONG = 5
DOWNGRADE_LOOKAHEAD_DAYS = 2

HARD_TYPES = {"long", "tempo", "intervals"}
# Which hard session wins when two compete for a slot.
PRIORITY = {"long": 3, "tempo": 2, "intervals": 1, "easy": 0, "recovery": 0}
# Statuses that mean a session occupies its day for training-load purposes.
LOAD_STATUSES = {"planned", "completed", "shortened"}

SCHEDULE_REASONS = {"schedule", "assignment", "exam", "travel", "work"}
BODY_REASONS = {"unwell", "fatigue", "pain"}

WORKOUTS = {
    "easy": {
        "label": "Easy run",
        "purpose": "Builds aerobic base without adding much fatigue.",
        "contribution": "Easy volume is what lets you finish the marathon comfortably.",
        "rpe": (3, 4),
    },
    "recovery": {
        "label": "Recovery run",
        "purpose": "Loosens the legs after a hard day while keeping the routine.",
        "contribution": "Helps you absorb the harder sessions around it.",
        "rpe": (2, 3),
    },
    "long": {
        "label": "Long run",
        "purpose": "Builds endurance and time on feet for race distance.",
        "contribution": "The key session for finishing the marathon.",
        "rpe": (4, 5),
    },
    "tempo": {
        "label": "Tempo run",
        "purpose": "Raises the pace you can hold comfortably for a long time.",
        "contribution": "Makes goal pace feel easier late in the race.",
        "rpe": (6, 7),
    },
    "intervals": {
        "label": "Intervals",
        "purpose": "Short hard repeats that improve running economy.",
        "contribution": "Adds speed reserve so race pace costs less effort.",
        "rpe": (7, 8),
    },
}


def structure(stype: str, duration: int) -> str:
    if stype == "easy":
        return f"{duration} min at conversational pace."
    if stype == "recovery":
        return f"{duration} min very easy; walk breaks are fine."
    if stype == "long":
        return f"{duration} min steady and easy. Practice drinking and fueling as you would on race day."
    if stype == "tempo":
        core = max(duration - 20, 10)
        return f"10 min easy, {core} min at comfortably-hard tempo, 10 min easy."
    if stype == "intervals":
        reps = max((duration - 25) // 5, 3)
        return f"15 min warm-up, {reps} x 3 min hard / 2 min jog, 10 min cool-down."
    return ""


def label(stype: str) -> str:
    return WORKOUTS[stype]["label"]


def is_load(session) -> bool:
    return session.status in LOAD_STATUSES


def placement_conflicts(sessions: Iterable, stype: str, day: date, ignore_ids=()) -> List[str]:
    """Training-rule conflicts for putting a session of `stype` on `day`."""
    if stype not in HARD_TYPES:
        return []
    out = []
    for other in sessions:
        if other.id in ignore_ids or not is_load(other):
            continue
        gap = abs((other.date - day).days)
        if other.type in HARD_TYPES and gap == 1:
            out.append(f"back-to-back with {label(other.type).lower()} on {other.date:%a %b %d}")
        if stype == "long" and other.type == "long" and gap < MIN_DAYS_BETWEEN_LONG and other.date != day:
            out.append(f"only {gap} days from the long run on {other.date:%a %b %d}")
    return out
