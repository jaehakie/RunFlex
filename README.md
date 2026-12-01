# RunFlex

RunFlex is a proposed running coach for students and other runners whose schedules change while they train for a race. It reads a connected calendar and proactively suggests how to adjust today's workout and the rest of the week's training.

## Why I’m building it

I recently finished a half marathon and want to finish the Daegu Marathon in February. Exams and university programs in Japan and Australia will change when and where I can run. If I lose a training slot, I want to know what I can do today and when I can pick up the training I need before race day.

## How it would work

1. Set a race goal, review the weekly plan, and connect a calendar to share availability.
2. Get a short daily briefing with the recommended workout, why it fits, and when to finish.
3. When a calendar change affects a planned workout, review a proposed update to today's session and the rest of the week. Confirm it before applying.
4. After a run, log whether I completed it and how it felt. The coach uses that feedback in the next recommendation.

For example, a meeting moves earlier and leaves 40 minutes before my next commitment. RunFlex proposes a 25-minute easy run, leaving 15 minutes for preparation and cleanup. It offers to move the long run and its fueling practice to an available slot later in the week, with a reason for the change.

## What I want to test

A general-purpose assistant with calendar access can also suggest training. RunFlex's hypothesis is that tracking the race goal, completed workouts, and unfinished race-prep tasks across several calendar changes will reduce the amount of information runners have to repeat and the number of edits they have to make.

The language model is planned to interpret calendar context and workout feedback and explain the recommendation. Scheduling and training rules would check the available time, completed workouts, and workout constraints before a proposed change is shown.

**Project status:** Planning. See [plan.md](plan.md) for the coaching features, agent design, development milestones, and evaluation plan.
