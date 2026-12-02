# Rehearsal: the landing page demos

Built with the stageshow skill (kit parts vendored in `stageshow/`, MIT). Each demo was
filmed in the skill's playground with `scripts/film.mjs --gate` before it moved here.

## Hero (`demos/HeroDemo.tsx`)

Gold: `hero-demo` for the beats and named targets, `fade-crop` for the frame. Kept the
mask on a wrapper with room for the shadow and only filler under the fade. Changed the
product to Todo's Today screen and sidebar, drawn from `TaskRow`, `TaskCheckbox`,
`SectionHeader` and the `New task` dialog, and the chips to the labels
`src/lib/quick-parse.ts` gives "Call mom today 7pm #family !high".

Beats: New task opens the editor, the task is typed and four chips arrive as their
phrases complete, Create files it at the top of Today (count rolls 3 to 4), "Pay the
electricity bill" is ticked and leaves (count 4 to 3), hold. About 13 s, plays once.
Poster: the editor with all four chips. Stop the demo / Replay below it (WCAG 2.2.2).

The stage is 1152 wide so the window's edges line up with the page's text column.

Compact (below 720 px): no sidebar; the window keeps a desktop shape by running off the
right with its content inside the visible width, and the chips drop their dismiss x so
all four fit on one row.

## Focus (`demos/FocusDemo.tsx`)

Gold: `static-card`. A still: the ring two thirds through on a task, the scratchpad
docked beside it with a ticked, an in-progress and an open item, the pad running on past
the crop. Compact (below 440 px) is the timer alone, the ring small enough to sit whole.

## Assistant (`demos/AssistantDemo.tsx`)

Gold: `ai-chat`. The request is typed into the composer and sent, "Updating 3 tasks" runs as the three rows leave
Today one after another, the label rolls to "Updated 3 tasks", Today empties into "All
clear for today", the answer streams. About 12 s, plays once; poster is the payoff.
Labels come from `src/server/assistant/labels.ts` (`bulk_update_tasks`). Compact is
one card with Today over the conversation, opening on the request already sent, so the
list emptying is still the payoff.

## Captured

Widths 1200 and 390 for each, `--states` sheets, the check beat at 120 ms, reduced
motion posters, dark mode on the real page (the look follows `.dark` on `<html>`).

Gate (last runs): hero wide `rehearsal passed`, hero 390 `rehearsal passed`, focus wide
and 390 `rehearsal passed`, assistant wide and 390 `rehearsal passed`.

Film lines left standing: `settle snap` and `jump` candidates from `Collapse` rows and
the cursor (not gate lines), `steps in its box` on rows that move by layout as a row
opens above them, and `half-pixel glyph` on chip icons. None is visible at full speed.

## Fresh-eye review

13 findings, all addressed: agents compact kept the list (one card), agents wide got a
composer with the thread anchored to it and a filler row under the crop, focus wide pad
runs past the crop, focus compact keeps the ring, hero compact chips fit one row (the
gate failure), hero dropped the In progress card so the new task leads, the scrim went
from 22% to 8% ink, Create is clicked instead of a keycap (no keycap on the content),
the dialog leaves in 120 ms before the list moves, the empty state opens on the last
row's clock so This week moves once, and "9:00 AM" no longer breaks. Re-filmed: every
gate `rehearsal passed`. Not done: flying the typed title into its row (the dialog now
clears first instead).

## Not checked

Touch on a real phone, Safari, a hidden-tab return mid-play, and the demos on a
tablet width between 720 and 1000 px, where the hero scales down to about 0.7.
