"""Sample runner, calendar, two-week training block, and demo scenarios.

All values are sample inputs. The race date is a placeholder; set it to the
real Daegu Marathon date when known.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

from .coach import Coach
from .models import Event, Goal, Session, State, Task

WEEK_START = date(2026, 11, 30)  # Monday


def d(i: int) -> date:
    return WEEK_START + timedelta(days=i)


def at(i: int, hhmm: str) -> datetime:
    h, m = (int(x) for x in hhmm.split(":"))
    return datetime.combine(d(i), time(h, m))


WEEKDAY = [(6 * 60 + 30, 8 * 60), (18 * 60, 21 * 60)]
WINDOWS = {0: WEEKDAY, 1: WEEKDAY, 2: WEEKDAY, 3: WEEKDAY, 4: WEEKDAY,
           5: [(6 * 60 + 30, 9 * 60 + 30)],
           6: [(7 * 60, 11 * 60)]}


def base_state(now: datetime = None) -> State:
    sessions = [
        Session("w1-tue", d(1), "tempo", 45, at(1, "18:30")),
        Session("w1-wed", d(2), "easy", 40, at(2, "07:00")),
        Session("w1-thu", d(3), "intervals", 50, at(3, "18:30")),
        Session("w1-sat", d(5), "long", 110, at(5, "06:35")),
        Session("w1-sun", d(6), "recovery", 30, at(6, "08:00")),
        Session("w2-tue", d(8), "tempo", 50, at(8, "18:30")),
        Session("w2-wed", d(9), "easy", 40, at(9, "07:00")),
        Session("w2-thu", d(10), "intervals", 55, at(10, "18:30")),
        Session("w2-sat", d(12), "long", 120, at(12, "06:35")),
        Session("w2-sun", d(13), "recovery", 30, at(13, "08:00")),
    ]
    events = []
    for i in list(range(0, 5)) + list(range(7, 12)):
        events.append(Event(f"ev-class-{i}", "Lectures", at(i, "09:00"), at(i, "17:00")))
    events += [
        Event("ev-seminar", "Research seminar", at(1, "19:30"), at(1, "21:00")),
        Event("ev-orientation", "Japan program orientation (Zoom)", at(5, "10:00"), at(5, "12:00")),
        Event("ev-brunch", "Family brunch", at(6, "09:00"), at(6, "11:00"), tentative=True),
        Event("ev-study", "Study group", at(12, "13:00"), at(12, "15:00")),
    ]
    tasks = [
        Task("t-fuel-1", "Fueling rehearsal",
             "Take a gel at 40 and 80 min; note how your stomach handles it.", "long", "w1-sat"),
        Task("t-pace", "Race-pace feel",
             "Run the last 10 min of the tempo block at goal marathon pace and note the effort.",
             "tempo", "w2-tue"),
        Task("t-fuel-2", "Race-morning rehearsal",
             "Eat your planned race breakfast 2.5 h before and carry race-day gels.", "long", "w2-sat"),
    ]
    return State(
        goal=Goal("Daegu Marathon", date(2027, 2, 21), "Finish strong (first marathon)"),
        windows=WINDOWS, events=events, sessions=sessions, tasks=tasks,
        now=now or at(1, "06:00"), horizon_end=d(13),
    )


def complete_before(state: State, day: date):
    """Mark every planned session before `day` as completed, closing its tasks."""
    for s in state.sessions:
        if s.date < day and s.status == "planned":
            s.status = "completed"
            s.feedback = {"rpe": None, "note": "sample history", "reason": None}
    for t in state.tasks:
        host = state.session(t.session_id) if t.session_id else None
        if host and host.status == "completed" and t.status != "closed":
            t.status, t.outcome = "closed", "Done (sample history)"


def _start(now: datetime) -> Coach:
    st = base_state(now)
    complete_before(st, now.date())
    c = Coach(st)
    c.log("start", f"Demo clock set to {now:%a %b %-d %H:%M}.")
    return c


def _move(eid, day, s, e):
    return lambda c: c.change_calendar({"op": "move", "event_id": eid, "date": d(day).isoformat(),
                                        "start": s, "end": e})


def _add(eid, title, day, s, e, tentative=False):
    return lambda c: c.change_calendar({"op": "add", "id": eid, "title": title, "date": d(day).isoformat(),
                                        "start": s, "end": e, "tentative": tentative})


def _remove(eid):
    return lambda c: c.change_calendar({"op": "remove", "event_id": eid})


def _batch(title, *changes):
    return lambda c: c.change_calendar_batch(list(changes), title)


def _ev(eid, title, day, s, e, tentative=False):
    return {"op": "add", "id": eid, "title": title, "date": d(day).isoformat(),
            "start": s, "end": e, "tentative": tentative}


SCENARIOS = [
    {
        "id": "meeting-earlier",
        "title": "Meeting moves earlier",
        "description": "Saturday 06:00. The long run (with a fueling rehearsal) is planned for 06:35. "
                       "The Zoom orientation moves from 10:00 to 07:10, leaving 40 minutes.",
        "now": at(5, "06:00"),
        "steps": [
            {"id": "move", "label": "Orientation moves to 07:10–09:10",
             "run": _move("ev-orientation", 5, "07:10", "09:10")},
        ],
    },
    {
        "id": "exam-week",
        "title": "Exam week",
        "description": "Monday of week 2. The exam timetable lands: Tuesday evening review, "
                       "a Wednesday-morning deadline, and an exam day on Thursday.",
        "now": at(7, "06:00"),
        "steps": [
            {"id": "timetable", "label": "Exam timetable published",
             "run": _batch(
                 "exam timetable published",
                 _ev("ev-exam-review", "Statistics exam review", 8, "17:30", "21:00"),
                 _ev("ev-deadline", "Group assignment sprint", 9, "06:00", "08:00"),
                 _ev("ev-exam", "Statistics exam", 10, "07:00", "12:00"),
                 _ev("ev-debrief", "Exam debrief + project meeting", 10, "17:30", "21:00"))},
        ],
    },
    {
        "id": "travel-weekend",
        "title": "Lost weekend: travel",
        "description": "Wednesday of week 2. A flight to Osaka takes Saturday morning and a program "
                       "welcome event takes Sunday. The long run carries a race-morning rehearsal.",
        "now": at(9, "06:00"),
        "steps": [
            {"id": "travel", "label": "Flight Sat + welcome event Sun",
             "run": _batch(
                 "travel plans synced",
                 _ev("ev-flight", "Flight ICN → KIX", 12, "06:00", "13:00"),
                 _ev("ev-welcome", "Program welcome event", 13, "08:00", "12:00"))},
            {"id": "cancel", "label": "Welcome event cancelled",
             "run": _remove("ev-welcome")},
        ],
    },
    {
        "id": "two-changes",
        "title": "Two changes, one task",
        "description": "Wednesday of week 2. Two separate calendar changes both hit the long run "
                       "that carries the race-morning rehearsal. Try applying the first proposal, or not.",
        "now": at(9, "06:00"),
        "steps": [
            {"id": "first", "label": "1. Lab meeting Sat 06:00–10:00",
             "run": _add("ev-lab", "Lab meeting", 12, "06:00", "10:00")},
            {"id": "second", "label": "2. Program welcome Sun 07:00–11:00",
             "run": _add("ev-welcome2", "Program welcome event", 13, "07:00", "11:00")},
        ],
    },
    {
        "id": "checkin",
        "title": "Hard run vs. missed run",
        "description": "Wednesday evening, week 1. Check in today's easy run. Each button restarts the "
                       "scenario, so you can compare the two coaching decisions.",
        "now": at(2, "20:00"),
        "steps": [
            {"id": "hard", "label": "Easy run felt 9/10", "reset": True,
             "run": lambda c: c.checkin("w1-wed", "completed", rpe=9, note="Legs heavy from the start")},
            {"id": "missed", "label": "Skipped: assignment due", "reset": True,
             "run": lambda c: c.checkin("w1-wed", "skipped", reason="assignment")},
        ],
    },
    {
        "id": "missed-tempo",
        "title": "Missed key session",
        "description": "Tuesday 21:00, week 1. The tempo run was skipped for an assignment deadline. "
                       "RunFlex looks for a make-up slot.",
        "now": at(1, "21:00"),
        "steps": [
            {"id": "skip", "label": "Check in: tempo skipped (assignment)",
             "run": lambda c: c.checkin("w1-tue", "skipped", reason="assignment")},
        ],
    },
    {
        "id": "free-play",
        "title": "Free play",
        "description": "Monday of week 1, nothing done yet. Use the calendar editor, check-ins, and "
                       "'Next day' to drive the coach yourself.",
        "now": at(0, "06:00"),
        "steps": [],
    },
]


def scenario(sid: str) -> dict:
    sc = next((s for s in SCENARIOS if s["id"] == sid), None)
    if sc is None:
        raise KeyError(sid)
    return sc


def start_scenario(sid: str) -> Coach:
    sc = scenario(sid)
    c = _start(sc["now"])
    c.log("start", f"Scenario: {sc['title']}")
    return c
