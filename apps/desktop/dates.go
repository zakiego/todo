package main

// Date rules, ported from the web app's src/lib/date.ts and
// src/lib/screen-filters.ts so the desktop lists match the web ones. Dates
// are the user's local calendar strings, "YYYY-MM-DD".

import (
	"math"
	"time"
)

const isoDate = "2006-01-02"

func todayISO(now time.Time) string { return now.Format(isoDate) }

func parseISO(s string) (time.Time, bool) {
	t, err := time.ParseInLocation(isoDate, s, time.Local)
	return t, err == nil
}

func addDays(iso string, n int) string {
	t, ok := parseISO(iso)
	if !ok {
		return iso
	}
	return t.AddDate(0, 0, n).Format(isoDate)
}

// startOfWeek is the Monday of iso's week (weeks run Monday to Sunday).
func startOfWeek(iso string) string {
	t, ok := parseISO(iso)
	if !ok {
		return iso
	}
	return addDays(iso, -((int(t.Weekday()) + 6) % 7))
}

func diffDays(from, to string) int {
	a, ok1 := parseISO(from)
	b, ok2 := parseISO(to)
	if !ok1 || !ok2 {
		return 0
	}
	// Round, so a daylight saving change doesn't make a 23-hour day count as zero.
	return int(math.Round(b.Sub(a).Hours() / 24))
}

type bucket int

const (
	bucketNone bucket = iota
	bucketOverdue
	bucketToday
	bucketTomorrow
	bucketWeek
	bucketNextWeek
	bucketLater
)

func str(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// bucketFor files a task by its due date or due week, as the web app does.
func bucketFor(t Task, today string) bucket {
	due := str(t.DueDate)
	if due != "" {
		switch d := diffDays(today, due); {
		case d < 0:
			return bucketOverdue
		case d == 0:
			return bucketToday
		case d == 1:
			return bucketTomorrow
		}
	}
	day := due
	if day == "" {
		day = str(t.DueWeek)
	}
	if day == "" {
		return bucketNone
	}
	week, thisWeek := startOfWeek(day), startOfWeek(today)
	switch {
	case week < thisWeek:
		return bucketOverdue
	case week == thisWeek:
		return bucketWeek
	case week == addDays(thisWeek, 7):
		return bucketNextWeek
	}
	return bucketLater
}

// dueByToday is overdue or due today: what the Today count shows.
func dueByToday(t Task, today string) bool {
	b := bucketFor(t, today)
	return b == bucketOverdue || b == bucketToday
}

// onToday is what the Today list shows: due by today, plus this week's
// week-level tasks.
func onToday(t Task, today string) bool {
	if dueByToday(t, today) {
		return true
	}
	return str(t.DueDate) == "" && str(t.DueWeek) == startOfWeek(today)
}

// dueFrom is what Upcoming shows: due today or later, or planned for this
// week or a later one.
func dueFrom(t Task, today string) bool {
	if d := str(t.DueDate); d != "" {
		return d >= today
	}
	w := str(t.DueWeek)
	return w != "" && w >= startOfWeek(today)
}

// The web's labels (src/lib/date.ts), word for word.

func yearOf(iso string) string { return iso[:4] }

// formatDayShort is "Tue, Dec 1", with the year when it isn't this year's.
func formatDayShort(iso, today string) string {
	t, ok := parseISO(iso)
	if !ok {
		return iso
	}
	day := t.Format("Mon, Jan 2")
	if yearOf(iso) != yearOf(today) {
		day += ", " + yearOf(iso)
	}
	return day
}

// formatDayFull is "3 December 2026".
func formatDayFull(iso string) string {
	t, ok := parseISO(iso)
	if !ok {
		return iso
	}
	return t.Format("2 January 2006")
}

// relativeDayLabel is Today, Tomorrow, Yesterday, a weekday this coming
// week, or the short date.
func relativeDayLabel(iso, today string) string {
	switch d := diffDays(today, iso); {
	case d == 0:
		return "Today"
	case d == 1:
		return "Tomorrow"
	case d == -1:
		return "Yesterday"
	case d > 1 && d < 7:
		t, _ := parseISO(iso)
		return t.Format("Monday")
	}
	return formatDayShort(iso, today)
}

// formatWeekRange is "Nov 30–Dec 6", or "Dec 7–13" inside one month.
func formatWeekRange(monday, today string) string {
	sunday := addDays(monday, 6)
	start, ok1 := parseISO(monday)
	end, ok2 := parseISO(sunday)
	if !ok1 || !ok2 {
		return monday
	}
	r := start.Format("Jan 2") + "–"
	if start.Month() == end.Month() {
		r += end.Format("2")
	} else {
		r += end.Format("Jan 2")
	}
	if yearOf(monday) != yearOf(today) && yearOf(sunday) != yearOf(today) {
		r += ", " + yearOf(sunday)
	}
	return r
}

// relativeWeekLabel is This week, Next week, In 2 weeks, Last week or
// "Week of Oct 12".
func relativeWeekLabel(monday, today string) string {
	switch diffDays(startOfWeek(today), startOfWeek(monday)) / 7 {
	case 0:
		return "This week"
	case 1:
		return "Next week"
	case 2:
		return "In 2 weeks"
	case -1:
		return "Last week"
	}
	t, _ := parseISO(monday)
	w := "Week of " + t.Format("Jan 2")
	if yearOf(monday) != yearOf(today) {
		w += ", " + yearOf(monday)
	}
	return w
}

// formatTime turns "18:00" into "6:00 PM".
func formatTime(hm string) string {
	t, err := time.Parse("15:04", hm)
	if err != nil {
		return hm
	}
	return t.Format("3:04 PM")
}

// bucketLabel is a due bucket's section heading.
var bucketLabel = map[bucket]string{
	bucketOverdue:  "Overdue",
	bucketToday:    "Today",
	bucketTomorrow: "Tomorrow",
	bucketWeek:     "This week",
	bucketNextWeek: "Next week",
	bucketLater:    "Later",
	bucketNone:     "Someday",
}

var bucketOrder = []bucket{bucketOverdue, bucketToday, bucketTomorrow, bucketWeek, bucketNextWeek, bucketLater, bucketNone}

// bucketMeta is the date a bucket's heading shows on its right.
func bucketMeta(b bucket, today string) string {
	switch b {
	case bucketToday:
		return formatDayShort(today, today)
	case bucketWeek:
		return formatWeekRange(startOfWeek(today), today)
	case bucketNextWeek:
		return formatWeekRange(addDays(startOfWeek(today), 7), today)
	}
	return ""
}

// dueAnchor is the day a task sorts on: its date, or its week's Sunday.
func dueAnchor(t *Task) string {
	if d := str(t.DueDate); d != "" {
		return d
	}
	if w := str(t.DueWeek); w != "" {
		return addDays(w, 6)
	}
	return ""
}

// compareTasks is the web's agenda order (src/lib/task-sort.ts): in progress
// first, closed last, then by day, week-level after dated, time, position,
// age.
func compareTasks(a, b *Task) int {
	if a.Completed != b.Completed {
		if a.Completed {
			return 1
		}
		return -1
	}
	wa, wb := a.Status == "in_progress", b.Status == "in_progress"
	if wa != wb {
		if wa {
			return -1
		}
		return 1
	}
	da, db := dueAnchor(a), dueAnchor(b)
	if da != db {
		switch {
		case da == "":
			return 1
		case db == "":
			return -1
		case da < db:
			return -1
		}
		return 1
	}
	if (str(a.DueWeek) == "") != (str(b.DueWeek) == "") {
		if str(a.DueWeek) != "" {
			return 1
		}
		return -1
	}
	ta, tb := str(a.DueTime), str(b.DueTime)
	if ta != tb {
		switch {
		case ta == "":
			return 1
		case tb == "":
			return -1
		case ta < tb:
			return -1
		}
		return 1
	}
	if a.Position != b.Position {
		if a.Position < b.Position {
			return -1
		}
		return 1
	}
	switch {
	case a.CreatedAt < b.CreatedAt:
		return -1
	case a.CreatedAt > b.CreatedAt:
		return 1
	}
	return 0
}
