# RunFlex prototype (Milestone 1)

A clickable demo of the coaching loop from [plan.md](../plan.md), with **no LLM and no real calendar**.
Everything runs on a sample calendar, a sample two-week training block, and a deterministic rule engine.

## Run it

```bash
cd prototype
python3 server.py            # open http://localhost:8000
python3 -m unittest discover -s tests -t .   # 23 evaluation tests
```

Python 3.9+, standard library only. Nothing to install.

## What to try

Pick a scenario in the left panel, press its step button, and review the proposal.

| Scenario | What it shows |
| --- | --- |
| Meeting moves earlier | README example: 40 free minutes → 25-min easy run + 15-min buffer; long run and fueling rehearsal move to Sunday, which overlaps a tentative brunch, so RunFlex asks first. Answer **No** to see the proposal replaced. |
| Exam week | One calendar sync → one alert. Tempo re-timed to the morning, easy run to the evening, exam day becomes rest (no back-to-back hard days). |
| Lost weekend: travel | No valid slot for the long run → task stays **open**, plus a trade-off option (long run Thursday, drop intervals). Then "Welcome event cancelled" → RunFlex revisits and places it on Sunday. |
| Two changes, one task | Two changes hit the same race-prep task. Apply the first proposal or not; the second one supersedes or re-plans. |
| Hard run vs. missed run | Same day, two check-ins, different decisions: RPE 9 downgrades Thursday's intervals; a run missed for an assignment keeps the plan. |
| Missed key session | Skipped tempo → "keep the plan" or a make-up trade-off. |
| Free play | Drive it yourself: calendar editor, check-ins, **Next day**. |

The plan view toggles between the **accepted plan** and the **proposed plan** (changes are outlined).
Nothing changes in the accepted plan until you press **Apply**.

## How it is built

```
runflex/
  models.py       data types (events, sessions, race-prep tasks, proposals, state)
  rules.py        PLACEHOLDER training/scheduling rules (buffers, hard-day spacing, RPE targets)
  slots.py        free-time math: preferred windows − busy events, tentative handling
  planner.py      affected-session detection; re-time → relocate → shorten/rest; task carry-forward
  validate.py     checks every option must pass before it is shown or applied
  explain.py      template text — the LLM stand-in for Milestone 3
  coach.py        agent loop: triggers, proposals, supersede/no-duplicate, answer/edit/apply/dismiss, check-in
  sample_data.py  sample runner, calendar, two-week block, scripted scenarios
  view.py         JSON view model for the UI
server.py         stdlib HTTP server + JSON API
static/           single-page UI (vanilla JS)
tests/            plan.md evaluation scenarios
```

Planner order for a session that no longer fits:
1. Re-time it the same day.
2. If it is a key session (long / tempo / intervals): move it to the nearest day that fits and keeps hard days apart, replacing an easy run there. Fill the old day with the longest easy run that fits, or rest.
3. If no day works: drop it if a later session of the same type exists (its tasks carry forward), otherwise keep it **unplaced** with its tasks open, and retry on every calendar change. Offer a trade-off option that replaces a lower-priority hard session.
4. Easy runs are shortened to fit (≥ 20 min) or become rest.

## Known limits (intentional for Milestone 1)

- State lives in memory; restarting the server resets it (persistence is Milestone 2).
- One time zone (Asia/Seoul); multi-time-zone travel is Milestone 4.
- Rule values in `rules.py` are placeholders, not coaching advice. Review coaching sources before choosing them.
- The Daegu Marathon date (Feb 21, 2027) is a placeholder in `sample_data.py`.
- Explanations are templates. In Milestone 3 an LLM rewrites them from the validated diff and reasons.
