# RunFlex development plan

## Product goal

Build a proactive running coach for students and other runners with changing schedules. The initial use case is preparing to finish the Daegu Marathon while balancing exams, assignments, and university programs in Japan and Australia.

RunFlex should read the runner's connected calendar, understand which changes affect training, and offer a recommendation before the runner asks. Each recommendation should answer three questions in plain language. What can I do today? Why does it fit my situation and goal? What happens to the rest of my training?

## Coaching experience

1. **Set up a goal.** Ask for the race date and goal, current running routine, preferred training windows, and recent training history. Show a starter plan for the runner to review and adjust.
2. **Start the day with a briefing.** Suggest one workout or a rest day. Show the workout purpose and structure, when it fits, and what it contributes to the race goal.
3. **Respond to calendar changes.** Recheck the current plan when an event changes the runner's available time. If a workout is affected, show why and propose changes to today's workout and upcoming sessions together. Ask a short follow-up when a free slot or the runner's current condition is uncertain.
4. **Let the runner decide.** Preview the changes and apply them only after approval. The runner can dismiss the proposal, edit it, or rest. Replace outdated proposals when a newer schedule change makes them invalid.
5. **Follow up after the workout.** Record whether the run was completed, shortened, or skipped, along with perceived effort or an optional note. A missed run due to an assignment and an unexpectedly difficult run should lead to different coaching decisions.

## Training recommendations

The coach can suggest easy or recovery runs, long runs, tempo sessions, intervals, or rest. Each workout has a purpose, an expected duration, and a structure the runner can follow. Use the race goal, training phase, recent completed sessions, runner feedback, and usable calendar windows to choose and place workouts. Offer an alternative when there is a meaningful trade-off the runner needs to decide.

Track race preparation tasks separately from individual sessions. Examples include rehearsing fueling and reviewing how the runner felt late in a long run. When a session moves, carry its task forward. If there is no suitable replacement slot, show that the task is still open and revisit it when availability changes. The task can be closed after the runner records its outcome.

**Example:** A meeting is moved earlier, leaving 40 minutes. RunFlex suggests a 25-minute easy run with a 15-minute buffer for preparation and cleanup. It checks whether the planned long run and its fueling rehearsal can move to Sunday without conflicting with the runner's calendar or the rest of the plan. If Sunday is only tentatively available, it asks for confirmation. The durations here are example inputs. Review coaching sources before choosing default workout and progression rules.

## Agent design

- **Triggers:** The daily briefing, a relevant calendar change, and new workout feedback. If a change leaves the accepted plan valid, keep the plan and avoid a duplicate alert.
- **Calendar access:** Request read-only availability first. Use time zones, busy blocks, preparation buffers, and the runner's preferred training times to calculate usable slots. A free calendar block is a candidate when the runner has not confirmed it.
- **Training state:** Keep the accepted plan, completed workouts, active race preparation tasks, and any pending proposal. Use the latest accepted state to evaluate each new event.
- **Language model:** Use an LLM through an API to extract useful context from event descriptions and workout notes when available, ask focused clarifying questions, and explain the proposed changes.
- **Planning and validation:** Use application logic for time calculations, workout selection and placement, and checks for overlaps and training constraints. Validate proposed changes before showing them. Applying a proposal should update the plan once and preserve completed workouts.

## Development roadmap

| Milestone | Scope |
| --- | --- |
| 1. Coaching prototype | Use a sample calendar and a sample training week. Build the daily briefing, calendar-change simulation, weekly plan preview, and apply or dismiss actions. Support multiple workout types and at least one race preparation task that survives rescheduling. |
| 2. Training history and feedback | Persist goals, plans, completed sessions, and task status. Add a quick workout check-in and verify that schedule conflicts and perceived effort can produce different next recommendations. |
| 3. Calendar and LLM integration | Start with one read-only calendar provider. Detect relevant changes, refresh the briefing, handle ambiguous availability, and generate explanations grounded in the checked plan. |
| 4. Travel Mode and evaluation | Suggest a nearby landmark loop for a workout that fits the runner's time and location, using map and weather data. Preserve the race plan and account for local time. Compare the coaching flow with a calendar-connected assistant. |

## Evaluation

Test an earlier meeting, an exam week, a lost weekend slot during travel, and an unexpectedly difficult workout. Include a sequence in which two schedule changes affect the same race preparation task. The prototype passes if it updates its recommendation when appropriate, fits the workout and buffer inside the available window, preserves completed sessions and unresolved tasks, and updates the accepted plan only after approval.

Compare RunFlex with a calendar-connected general-purpose assistant using the same goal, calendar, workout history, training rules, and sequence of changes. Track whether each notices changes without a prompt where supported, how often a recommendation violates a scheduling or training rule, whether race preparation tasks remain visible, and how many repeated explanations or manual corrections the runner needs before accepting a plan.
