"""Evaluation scenarios from plan.md, run against the rule engine.

Run from prototype/:  python3 -m unittest -v
"""
import copy
import unittest
from datetime import timedelta

from runflex.coach import CoachError
from runflex.rules import BUFFER_AFTER, BUFFER_BEFORE
from runflex.sample_data import at, d, scenario, start_scenario
from runflex.slots import session_fit


def run(sid, *steps):
    c = start_scenario(sid)
    for step_id in steps:
        st = next(s for s in scenario(sid)["steps"] if s["id"] == step_id)
        st["run"](c)
    return c


def opt(c, oid="a"):
    return next(o for o in c.state.proposal.options if o.id == oid)


def sess(sessions, sid):
    return next(s for s in sessions if s.id == sid)


def task(tasks, tid):
    return next(t for t in tasks if t.id == tid)


class MeetingMovesEarlier(unittest.TestCase):
    def setUp(self):
        self.c = run("meeting-earlier", "move")
        self.o = opt(self.c)

    def test_today_gets_25_min_easy_run_with_buffer_inside_40_min_gap(self):
        easy = next(s for s in self.o.sessions if s.date == d(5) and s.status == "planned")
        self.assertEqual((easy.type, easy.duration), ("easy", 25))
        self.assertGreaterEqual(easy.start - timedelta(minutes=BUFFER_BEFORE), at(5, "06:30"))
        self.assertLessEqual(easy.end + timedelta(minutes=BUFFER_AFTER), at(5, "07:10"))

    def test_long_run_and_fueling_task_move_to_sunday(self):
        lr = sess(self.o.sessions, "w1-sat")
        self.assertEqual(lr.date, d(6))
        self.assertEqual(task(self.o.tasks, "t-fuel-1").session_id, "w1-sat")
        self.assertTrue(any(t["task_id"] == "t-fuel-1" for t in self.o.task_changes))

    def test_tentative_sunday_requires_confirmation_before_apply(self):
        self.assertEqual(len(self.o.questions), 1)
        with self.assertRaises(CoachError):
            self.c.apply(self.c.state.proposal.id, "a")
        q = self.o.questions[0]
        self.c.answer(self.c.state.proposal.id, q.id, "yes")
        self.c.apply(self.c.state.proposal.id, "a")
        self.assertEqual(self.c.state.session("w1-sat").date, d(6))

    def test_accepted_plan_unchanged_until_approval(self):
        self.assertEqual(self.c.state.session("w1-sat").date, d(5))
        self.assertEqual(self.c.state.plan_version, 1)

    def test_answer_no_supersedes_and_carries_task_to_next_long_run(self):
        p = self.c.state.proposal
        self.c.answer(p.id, self.o.questions[0].id, "no")
        self.assertEqual(p.status, "superseded")
        new = opt(self.c)
        self.assertEqual(sess(new.sessions, "w1-sat").status, "dropped")
        self.assertEqual(task(new.tasks, "t-fuel-1").session_id, "w2-sat")

    def test_all_checks_pass(self):
        self.assertTrue(all(ch["ok"] for ch in self.o.checks), self.o.checks)


class ExamWeek(unittest.TestCase):
    def setUp(self):
        self.c = run("exam-week", "timetable")
        self.o = opt(self.c)

    def test_single_alert_for_one_calendar_sync(self):
        self.assertEqual(sum(1 for l in self.c.state.log if l["kind"] == "proposal"), 1)

    def test_tempo_retimed_to_morning_and_easy_to_evening(self):
        self.assertEqual(sess(self.o.sessions, "w2-tue").start, at(8, "07:00"))
        self.assertEqual(sess(self.o.sessions, "w2-wed").start.hour, 18)

    def test_exam_day_becomes_rest_without_back_to_back_hard_days(self):
        self.assertEqual(sess(self.o.sessions, "w2-thu").status, "unplaced")
        self.assertFalse(any(s.date == d(10) and s.status == "planned" for s in self.o.sessions))
        self.assertTrue(all(ch["ok"] for ch in self.o.checks), self.o.checks)

    def test_every_planned_session_fits_with_buffer(self):
        for s in self.o.sessions:
            if s.status == "planned" and s.date >= self.c.state.today:
                self.assertTrue(session_fit(self.c.state, s)[0], s)


class TravelWeekend(unittest.TestCase):
    def test_task_stays_open_and_tradeoff_offered(self):
        c = run("travel-weekend", "travel")
        a = opt(c)
        self.assertEqual(sess(a.sessions, "w2-sat").status, "unplaced")
        self.assertEqual(task(a.tasks, "t-fuel-2").status, "open")
        b = opt(c, "b")
        self.assertEqual(sess(b.sessions, "w2-sat").date, d(10))
        self.assertEqual(sess(b.sessions, "w2-thu").status, "dropped")

    def test_open_task_is_revisited_when_availability_changes(self):
        c = run("travel-weekend", "travel")
        c.apply(c.state.proposal.id, "a")
        self.assertEqual(task(c.state.tasks, "t-fuel-2").status, "open")
        scenario("travel-weekend")["steps"][1]["run"](c)  # welcome event cancelled
        o = opt(c)
        self.assertEqual(sess(o.sessions, "w2-sat").date, d(13))
        self.assertEqual(sess(o.sessions, "w2-sat").status, "planned")
        self.assertEqual(task(o.tasks, "t-fuel-2").status, "scheduled")


class TwoChangesOneTask(unittest.TestCase):
    def test_second_change_supersedes_unapplied_proposal(self):
        c = run("two-changes", "first")
        first = c.state.proposal
        scenario("two-changes")["steps"][1]["run"](c)
        self.assertEqual(first.status, "superseded")
        self.assertEqual(task(opt(c).tasks, "t-fuel-2").status, "open")
        with self.assertRaises(CoachError):
            c.apply(first.id, "a")

    def test_task_follows_through_both_changes_when_first_is_applied(self):
        c = run("two-changes", "first")
        c.apply(c.state.proposal.id, "a")
        self.assertEqual(c.state.session("w2-sat").date, d(13))
        scenario("two-changes")["steps"][1]["run"](c)
        a = opt(c)
        self.assertEqual(task(a.tasks, "t-fuel-2").status, "open")
        b = opt(c, "b")
        self.assertEqual(task(b.tasks, "t-fuel-2").session_id, "w2-sat")
        self.assertEqual(sess(b.sessions, "w2-sat").date, d(10))


class Feedback(unittest.TestCase):
    def test_hard_easy_run_downgrades_next_hard_session(self):
        c = run("checkin", "hard")
        thu = sess(opt(c).sessions, "w1-thu")
        self.assertEqual((thu.type, thu.duration), ("easy", 30))

    def test_missed_easy_run_for_assignment_keeps_plan(self):
        c = run("checkin", "missed")
        self.assertIsNone(c.state.proposal)
        self.assertEqual(c.state.session("w1-thu").type, "intervals")

    def test_missed_tempo_offers_makeup_tradeoff(self):
        c = run("missed-tempo", "skip")
        p = c.state.proposal
        self.assertEqual(p.options[0].label, "Keep the plan")
        b = opt(c, "b")
        mk = next(s for s in b.sessions if s.id.startswith("w1-tue-makeup"))
        self.assertEqual((mk.date, mk.type), (d(3), "tempo"))


class AgentBehaviour(unittest.TestCase):
    def test_irrelevant_change_sends_no_alert(self):
        c = start_scenario("free-play")
        c.change_calendar({"op": "add", "title": "Lunch", "date": d(2).isoformat(),
                           "start": "12:00", "end": "13:00"})
        self.assertIsNone(c.state.proposal)
        self.assertEqual(c.state.log[-1]["kind"], "noalert")

    def test_repeat_change_does_not_duplicate_alert(self):
        c = run("meeting-earlier", "move")
        pid = c.state.proposal.id
        c.change_calendar({"op": "add", "title": "Lunch", "date": d(5).isoformat(),
                           "start": "12:00", "end": "13:00"})
        self.assertEqual(c.state.proposal.id, pid)

    def test_dismissed_proposal_is_not_reraised(self):
        c = run("meeting-earlier", "move")
        c.dismiss(c.state.proposal.id)
        c.change_calendar({"op": "add", "title": "Lunch", "date": d(5).isoformat(),
                           "start": "12:00", "end": "13:00"})
        self.assertIsNone(c.state.proposal)

    def test_apply_preserves_completed_sessions(self):
        c = run("travel-weekend", "travel")
        done_before = copy.deepcopy([s for s in c.state.sessions if s.status == "completed"])
        c.apply(c.state.proposal.id, "b")
        done_after = [s for s in c.state.sessions if s.status == "completed"]
        self.assertEqual([(s.id, s.date, s.start) for s in done_before],
                         [(s.id, s.date, s.start) for s in done_after])
        self.assertEqual(c.state.plan_version, 2)

    def test_rest_today_edit(self):
        c = run("meeting-earlier", "move")
        p = c.state.proposal
        easy = next(s for s in opt(c).sessions if s.date == d(5) and s.status == "planned")
        c.edit(p.id, "a", easy.id, rest=True)
        self.assertFalse(any(s.date == d(5) and s.status == "planned" for s in opt(c).sessions))

    def test_edit_that_breaks_buffer_fails_validation(self):
        c = run("meeting-earlier", "move")
        p = c.state.proposal
        easy = next(s for s in opt(c).sessions if s.date == d(5) and s.status == "planned")
        c.edit(p.id, "a", easy.id, duration=40)
        self.assertFalse(opt(c).checks[0]["ok"])


if __name__ == "__main__":
    unittest.main()
