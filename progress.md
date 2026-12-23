# RunFlex progress

**Last updated:** 2026-12-03

**Phase:** Milestone 1 prototype built and waiting for review. The open questions below are still unanswered, so the build uses the proposed values.

## Implementation status

All parts of the Milestone 1 design are built. `npm test` runs 141 tests and `npm run build` produces the PWA.

| Part | Where |
| --- | --- |
| Time zones, local dates, interval math | `src/core/time.ts` |
| Workout types, buffer split, workout structure | `src/core/workouts.ts` |
| Free time, confirmed and candidate slots, placement search | `src/core/slots.ts` |
| Training rule validation | `src/core/rules.ts` |
| Race preparation task status | `src/core/tasks.ts` |
| Proposal drafting after a calendar change | `src/core/planner.ts` |
| State engine: apply, dismiss, review, edit, rest today, answers, buffer changes, replacing outdated proposals | `src/core/engine.ts` |
| Daily briefing | `src/core/briefing.ts` |
| Sample runner, week, calendar and scenarios | `src/data/scenarios.ts` |
| Screens and Korean and English text | `src/ui/` |
| PWA manifest, service worker, icons | `vite.config.ts`, `public/`, `scripts/generate-icons.mjs` |

## Confirmed decisions

These were decided by the project owner.

| Topic | Decision |
| --- | --- |
| Prior implementation | None. Start fresh. |
| App form | Progressive web app (PWA). |
| Calendar | Sample calendar only. This is still a prototype. |
| Scope | Milestone 1 only. Milestone 2 gets its own design. |
| Language model | Not used in Milestone 1. Explanations and confirmation questions come from templates. |
| Calendar changes | Replay prebuilt scenarios. No calendar editing UI. |
| UI language | Korean and English, switchable. |

## Reference material

[docs/running-training-references.md](docs/running-training-references.md) summarizes the research collected for the coaching rules. It answers the earlier question about which sources the rules should follow. The proposed design was drafted separately and has been checked against it.

| Reference conclusion | Proposed design |
| --- | --- |
| No fixed 10% weekly increase rule | Same. Not adopted. |
| Warn when a moved long run is 10% or more longer than the longest run of the past 30 days | The engine never proposes such a run. A runner's edit that crosses the line gets a warning and is not blocked. In weeks planned from 2026-12-15 on, the line is 5 minutes when the longest run is under 50 minutes, where 10% is less than one 5-minute step. |
| ACWR is a monitoring metric and not a hard constraint | Not computed in Milestone 1. |
| Guide intensity with pace or heart rate together with the talk test and RPE | Differs. The proposal uses perceived effort only. See the open questions. |
| A high share of easy running | The sample week will be mostly easy running. |

Both documents rely on abstracts and search result summaries. Full texts have not been read. The reference document names the papers to check first.

## Milestone 1 design

### Approach

Vite, React, and TypeScript with a PWA plugin, served as static files with no server. Templates remove the need for a server in Milestone 1, so this replaces the earlier Next.js suggestion. Coaching logic lives in pure TypeScript modules separate from the UI, so a server can be added in Milestone 3 without changing the logic.

Alternatives considered:

- **Next.js with PWA setup.** Provides a server for the later LLM key and calendar login, but Milestone 1 would not use it.
- **TypeScript with no framework.** Fewest dependencies, but screen state and two-language copy would be built by hand.

### Structure

- `core`: slot calculation, training rule validation, proposal generation, and apply logic. No UI dependencies.
- `data`: fictional runner profile, sample training week, sample calendar, and scenarios.
- `ui`: screens and the Korean and English message catalogs.

`core` returns each explanation as a reason code with values. The UI renders the sentence from a template in the selected language. The LLM will later plug in at this boundary.

State is held in memory and resets to the sample state on reload. Persistence belongs to Milestone 2.

### Engine flow

1. On day start or scenario replay, compute usable slots from free calendar time minus the buffer.
2. If the accepted plan is still valid, keep it and show no alert.
3. Otherwise, combine the change to today's workout and the moves of displaced workouts into one proposal. Show only proposals that pass rule validation.
4. Attach a confirmation question when the only remaining slot is outside the preferred training windows or overlaps a tentative event.
5. A newer change replaces any pending proposal.
6. Apply updates the plan once, only after approval. Completed workouts never change.

### Race preparation tasks

Two tasks are tied to the long run: the fueling rehearsal and the late-long-run check. A task moves with its long run. If no slot fits, the task stays open and is proposed again when time frees up.

### Screens

- **Today:** briefing (workout, purpose, structure, time, reason) and any pending proposal.
- **Week:** plan and calendar, task status, and a before-and-after comparison for a proposal.
- **Proposal actions:** apply, dismiss, edit (time and duration), or rest.
- **Scenario panel:** play the next change, or reset.
- **Settings:** language and buffer.

### Scenarios

Each scenario is a fixture that the UI replays and the automated tests run.

| Scenario | What happens |
| --- | --- |
| Meeting moved earlier | Saturday 14:20. The capstone meeting moves into the long run slot. RunFlex suggests a 25-minute easy run with a 15-minute buffer in the 40 minutes left, moves the long run and both tasks to Sunday 15:30, and asks whether the tentative study group is happening. Two more Sunday changes replace the proposal twice while the tasks stay with the long run. A last change that touches nothing raises no new alert. |
| Exam week | Monday. Exams and a review session block three training evenings. Tempo and easy runs move to the morning; the intervals land at 17:05 on Thursday with a question because that time is outside the usual windows. A change that does not touch the plan keeps the proposal. When the Thursday study group moves, the intervals go back to the morning. |
| Lost weekend while traveling | Friday in Seoul, weekend in Sydney. A field trip takes the weekend: the long run is dropped, both tasks stay open, and the Sunday easy run moves, all in Sydney time. When the Sunday trip is shortened, the long run comes back with its tasks. |

The "unexpectedly difficult workout" evaluation case needs workout check-ins and moves to Milestone 2.

### Default training rules

| Rule | Milestone 1 default | Basis |
| --- | --- | --- |
| Spacing of hard sessions (long run, tempo, intervals) | Never on consecutive days | Hard/easy principle; 48 to 72 hours of recovery |
| Long runs per week | One | Coaching convention |
| No cramming of missed volume | Never propose a run more than 10% longer than the longest run of the past 30 days. Warn if the runner's edit crosses that line. In weeks planned from 2026-12-15 on, the line is 5 minutes when the longest run is under 50 minutes, where 10% is less than one 5-minute step. | 2025 observational study of about 5,200 runners. The 5-minute step is an assumption set by the project owner. |
| Long run at 25–30% of weekly volume | Show a note; do not block | Daniels guideline |
| 10% weekly distance increase cap | Not adopted | 2022 review found weak support |
| Minimum workout length | 20-minute easy run; suggest rest below that | Assumption (secondary sources only) |
| Fueling rehearsal requirement | Long run of 90 minutes or more | Assumption (the 30–60 g/h carbohydrate guidance applies to prolonged exercise) |
| Taper | No long run within seven days of the race. In weeks planned from 2026-12-15 on, easy runs in the last six days before the race are 60% of the usual easy run, never below the minimum workout length. | Meta-analysis: two weeks with volume reduced 41–60%. Reducing only the last six days is an assumption. |

The long-run share is a note and not a blocking rule because plans with three or four runs a week often put 40–50% of weekly volume in the long run. Blocking would flag the sample week itself.

The basis column comes from search result summaries, not full texts. The search returned a PMC link that appears to be the 2025 cohort study, which the reference document lists as unconfirmed. The link has not been opened to verify it.

### Outside Milestone 1

- LLM, real calendar connection, persistence, push notifications, Travel Mode.
- Goal setup screen. The sample profile is fixed.
- Post-workout check-in. The "unexpectedly difficult workout" evaluation scenario moves to Milestone 2.

## Defaults assumed but not yet confirmed

These came from the first round of questions. They are built into the proposed design and need review with it.

- The runner profile and sample week use fictional values. Intensity is expressed as perceived effort, since the goal is to finish. The reference document recommends a different approach; see the open questions.
- Rescheduling stays within the week. No periodized plan through race day is generated.
- Free time inside preferred training windows counts as confirmed. Free time outside them, or under a tentative event, needs confirmation.
- The buffer is one user setting, 15 minutes by default.
- A relevant change is one that overlaps a workout and its buffer, or one that opens a slot for an open task.
- Editing a proposal changes time and duration only. A dismissed proposal leaves a conflict marker and does not alert again.
- Race preparation tasks come from a predefined list. Runners cannot add their own in Milestone 1.

These were added while building the planner:

- The buffer is split into a third before the run and the rest after it: 5 minutes of preparation and 10 minutes of cleanup for a 15-minute buffer.
- A moved hard session never lands on a day next to another hard session. It may swap days with an easy run.
- A long run with no full-length slot is shortened, down to 60 minutes, and dropped below that. A race preparation task reopens when the long run becomes shorter than the task needs.
- A tempo or interval session that cannot move becomes an easy run in the confirmed time left on its day, or is dropped.
- Easy runs stay on their day, shortened to at least 20 minutes if needed, or become a rest day. They are not pushed onto another day.
- When today's hard session moves away, a short easy run is suggested in the confirmed time left today.
- All suggested times sit on a 5-minute grid.

## Open questions

Still open. The build uses the proposed values until these are answered:

1. Is the proposed design acceptable, or which parts should change?
2. Are the two assumed values acceptable: a 20-minute minimum workout and a 90-minute minimum for the fueling rehearsal?
3. How should Milestone 1 guide intensity? The reference document recommends pace or heart rate together with the talk test and RPE. The proposal uses perceived effort only.

Deferred to later milestones:

- **Feedback rules (Milestone 2):** the effort scale, skip reasons, and whether workout data is manual only or imported from Strava or Garmin.
- **Calendar permissions (Milestone 3):** plan.md asks for read-only availability first, but reading event descriptions and recognizing an exam week need titles and descriptions. The access level and provider are undecided.
- **Notifications and runtime:** in-app only, or push, email, or messenger; local single-user, or deployed with login.
- **LLM:** provider and model.
- **Evaluation baseline:** which assistant to compare against, and whether repeated explanations and manual corrections are counted by hand or by script.

## Next steps

1. Review the prototype and answer the open questions.
2. Design Milestone 2: persistence and the workout check-in.

## Sources

- [How the Workout and Recovery Process Works (RunnersConnect)](https://runnersconnect.net/running-injury-prevention/how-the-workout-and-recovery-process-works/)
- [Training Insights from Alex Ostberg (RunnersConnect)](https://runnersconnect.net/training-insights-alex-ostberg/)
- [Six ways to train for recovery (Active.com)](https://www.active.com/running/articles/six-ways-to-train-for-recovery)
- [Mastering the long run (Outside)](https://www.outsideonline.com/health/running/training-advice/running-101/mastering-the-long-run/?scope=anon)
- [The Myth of the 10 Percent Rule (Outside)](https://run.outsideonline.com/training/getting-started/myth-of-the-10-percent-rule/?scope=anon)
- [2022 systematic review of running injuries (PMC)](https://pmc.ncbi.nlm.nih.gov/articles/PMC9528699)
- [2025 single-session distance spike study (PMC)](https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110)
- [Effects of tapering on performance: a meta-analysis (PubMed)](https://pubmed.ncbi.nlm.nih.gov/17762369/)
- [Effects of tapering in endurance athletes, 2023 (PMC)](https://pmc.ncbi.nlm.nih.gov/articles/PMC10171681/)
- [Carbohydrate intake during exercise (PubMed)](https://pubmed.ncbi.nlm.nih.gov/24791914/)
- [What is an easy run (Sports Direct)](https://www.sportsdirect.com/the-zone/running/what-is-an-easy-run)
