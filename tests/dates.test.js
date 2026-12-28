import test from "node:test";
import assert from "node:assert/strict";
import {
  toDate,
  toMillis,
  getDateParts,
  monthLabel,
  formatDate,
  formatDuration,
  buildTimeline,
  availableYears
} from "../src/lib/dates.js";

const iso = (year, monthIndex, day, hour = 12) => new Date(year, monthIndex, day, hour).toISOString();

test("toDate / toMillis tolerate junk and return null for invalid input", () => {
  assert.equal(toDate(null), null);
  assert.equal(toDate(""), null);
  assert.equal(toDate("not a date"), null);
  assert.equal(toDate(undefined), null);
  const date = new Date(2024, 4, 17);
  assert.equal(toDate(date), date);
  assert.equal(toDate(date.toISOString()).getTime(), date.getTime());
  assert.equal(toDate(date.getTime()).getTime(), date.getTime());
  assert.equal(toMillis("nope"), null);
  assert.equal(toMillis(iso(2024, 4, 17)), new Date(2024, 4, 17, 12).getTime());
});

test("getDateParts returns local calendar parts", () => {
  assert.deepEqual(getDateParts(iso(2023, 0, 9, 23)), { year: 2023, month: 0, day: 9 });
  assert.equal(getDateParts("invalid"), null);
});

test("monthLabel guards range", () => {
  assert.equal(monthLabel(0), "January");
  assert.equal(monthLabel(11), "December");
  assert.equal(monthLabel(4, "short"), "May");
  assert.equal(monthLabel(-1), null);
  assert.equal(monthLabel(12), null);
  assert.equal(monthLabel("3"), null);
});

test("formatDate handles invalid and styles", () => {
  assert.equal(formatDate("bogus"), "Unknown date");
  assert.match(formatDate(iso(2024, 4, 17)), /2024/);
  assert.match(formatDate(iso(2024, 4, 17), "short"), /May/);
  assert.match(formatDate(iso(2024, 4, 17), "long"), /Friday/);
});

test("formatDuration formats seconds into m:ss and h:mm:ss", () => {
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(9), "0:09");
  assert.equal(formatDuration(75), "1:15");
  assert.equal(formatDuration(3661), "1:01:01");
  assert.equal(formatDuration(-1), null);
  assert.equal(formatDuration(NaN), null);
  assert.equal(formatDuration("12"), null);
  assert.equal(formatDuration(null), null);
});

test("buildTimeline derives years and months from the actual items", () => {
  const items = [
    { id: "a", kind: "photo", date: iso(2022, 10, 3) },
    { id: "b", kind: "video", date: iso(2022, 10, 20) },
    { id: "c", kind: "photo", date: iso(2022, 2, 1) },
    { id: "d", kind: "video", date: iso(2024, 4, 12) },
    { id: "e", kind: "photo", date: iso(2024, 4, 18) },
    { id: "f", kind: "photo", date: iso(2024, 0, 5) },
    { id: "g", kind: "photo", date: "not-a-date" }
  ];
  const { years, undated } = buildTimeline(items);
  assert.equal(undated, 1);
  assert.deepEqual(years.map((y) => y.year), [2024, 2022]);

  const y2024 = years[0];
  assert.equal(y2024.count, 3);
  assert.equal(y2024.photos, 2);
  assert.equal(y2024.videos, 1);
  assert.deepEqual(y2024.months.map((m) => m.month), [0, 4]);
  assert.equal(y2024.months[1].label, "May");
  assert.equal(y2024.months[1].count, 2);
  assert.equal(y2024.months[1].photos, 1);
  assert.equal(y2024.months[1].videos, 1);

  const y2022 = years[1];
  assert.equal(y2022.count, 3);
  assert.equal(y2022.photos, 2);
  assert.equal(y2022.videos, 1);
  assert.deepEqual(y2022.months.map((m) => [m.month, m.count]), [[2, 1], [10, 2]]);
  assert.equal(y2022.months[1].label, "November");
});

test("buildTimeline on empty collection returns no years", () => {
  assert.deepEqual(buildTimeline([]), { years: [], undated: 0 });
});

test("availableYears lists unique years newest first", () => {
  const items = [
    { date: iso(2021, 0, 1) },
    { date: iso(2024, 5, 1) },
    { date: iso(2021, 8, 1) },
    { date: "bad" },
    { date: iso(2023, 2, 1) }
  ];
  assert.deepEqual(availableYears(items), [2024, 2023, 2021]);
  assert.deepEqual(availableYears([]), []);
});
