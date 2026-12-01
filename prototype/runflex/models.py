"""Core data types for the RunFlex prototype.

All times are naive local datetimes in a single time zone (see State.timezone).
Multi-time-zone support is a Milestone 4 (Travel Mode) concern.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Dict, List, Optional, Tuple


@dataclass
class Event:
    """A calendar event. Busy unless it is tentative and the runner said it is free."""
    id: str
    title: str
    start: datetime
    end: datetime
    tentative: bool = False
    # For tentative events: None = unknown, "free" = runner confirmed it won't block a run,
    # "busy" = runner confirmed it is happening.
    runner_status: Optional[str] = None


@dataclass
class Session:
    id: str
    date: date
    type: str  # easy | recovery | long | tempo | intervals
    duration: int  # minutes
    start: Optional[datetime]
    # planned | completed | shortened | skipped | unplaced | dropped
    status: str = "planned"
    feedback: Optional[dict] = None

    @property
    def end(self) -> Optional[datetime]:
        if self.start is None:
            return None
        return self.start + timedelta(minutes=self.duration)


@dataclass
class Task:
    """A race-preparation task tracked separately from any single session."""
    id: str
    title: str
    detail: str
    needs: str  # session type that can host it, e.g. "long"
    session_id: Optional[str]
    status: str = "scheduled"  # scheduled | open | closed
    outcome: str = ""
    history: List[str] = field(default_factory=list)


@dataclass
class Goal:
    race: str
    race_date: date
    target: str


@dataclass
class Question:
    id: str
    text: str
    event_id: str
    session_id: str
    answer: Optional[str] = None  # "yes" | "no"


@dataclass
class Option:
    """One candidate plan inside a proposal."""
    id: str
    label: str
    sessions: List[Session]
    tasks: List[Task]
    reasons: Dict[str, str]
    notes: List[str]
    changes: List[dict] = field(default_factory=list)
    task_changes: List[dict] = field(default_factory=list)
    questions: List[Question] = field(default_factory=list)
    checks: List[dict] = field(default_factory=list)
    summary: str = ""


@dataclass
class Proposal:
    id: str
    trigger: str
    created_at: datetime
    plan_version: int
    calendar_version: int
    options: List[Option]
    status: str = "pending"  # pending | applied | dismissed | superseded


@dataclass
class State:
    goal: Goal
    # weekday (0=Mon) -> list of (start_minute, end_minute) preferred training windows
    windows: Dict[int, List[Tuple[int, int]]]
    events: List[Event]
    sessions: List[Session]
    tasks: List[Task]
    now: datetime
    horizon_end: date
    timezone: str = "Asia/Seoul"
    plan_version: int = 1
    calendar_version: int = 1
    proposal: Optional[Proposal] = None
    past_proposals: List[Proposal] = field(default_factory=list)
    dismissed_signatures: List[tuple] = field(default_factory=list)
    log: List[dict] = field(default_factory=list)
    seq: int = 0

    @property
    def today(self) -> date:
        return self.now.date()

    def next_id(self, prefix: str) -> str:
        self.seq += 1
        return f"{prefix}-{self.seq}"

    def session(self, sid: str) -> Optional[Session]:
        return next((s for s in self.sessions if s.id == sid), None)

    def event(self, eid: str) -> Optional[Event]:
        return next((e for e in self.events if e.id == eid), None)
