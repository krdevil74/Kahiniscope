import assert from "node:assert/strict";
import test from "node:test";

import {
  archivedInMonth,
  earlierYear,
  foldedMonthNote,
  paidAllTime,
  withArchivedMonths,
  yearNote,
  yearsOf,
  yearsPaid,
  type ArchivedYear,
} from "./payment-archive.ts";
import type { Payment } from "./payments.ts";

function payment(overrides: Partial<Payment>): Payment {
  return {
    id: "p", taskId: "t", uid: "A", episodeId: "ep41", taskType: "Voice recording",
    status: "paid", unit: "voice-narration", quantity: null, rate: null,
    estimatedAmount: null, finalAmount: null, recordingMinutes: null,
    wordCount: null, comment: null, approvedAt: null, paidAt: null,
    settledFromAdvance: false, workAmount: null, proofAttachedAt: null, proofExpiresAt: null,
    ...overrides,
  };
}

function archive(overrides: Partial<ArchivedYear>): ArchivedYear {
  return { uid: "A", year: 2026, total: 0, count: 0, fromAdvance: 0, months: {}, ...overrides };
}

// Artist A: 100 + 300 + 500 + 50 + 200 from 2026, all folded by 2028.
const A_2026 = archive({
  total: 1150,
  count: 5,
  months: { 2: { total: 100, count: 1 }, 5: { total: 300, count: 1 }, 8: { total: 500, count: 1 }, 11: { total: 250, count: 2 } },
});

test("all time adds the folded years to the loose payments", () => {
  const loose = [
    payment({ finalAmount: 700, paidAt: new Date(2027, 5, 1) }),
    payment({ finalAmount: 999, status: "pending" }), // owed, not paid
  ];
  assert.deepEqual(paidAllTime(loose, [A_2026]), { total: 1850, count: 6 });
});

test("in 2028, picking 2026 shows one total for the whole year", () => {
  const [y2026] = yearsPaid([], [A_2026]);
  assert.equal(y2026.year, 2026);
  assert.equal(y2026.total, 1150);
  assert.equal(y2026.foldedCount, 5);
  assert.match(yearNote(y2026), /5 payments, kept as one total/);
});

test("a year on the line adds its folded part and its loose part", () => {
  const years = yearsPaid(
    [
      payment({ finalAmount: 80, paidAt: new Date(2026, 11, 20) }),
      payment({ finalAmount: 400, paidAt: new Date(2027, 0, 3) }),
    ],
    [archive({ total: 900, count: 3 })]
  );
  assert.deepEqual(
    years.map((y) => [y.year, y.total, y.count, y.foldedCount]),
    [
      [2027, 400, 1, 0],
      [2026, 980, 4, 3],
    ]
  );
  assert.equal(yearNote(years[1]), "4 payments · 3 older than a year, kept as one total");
  assert.equal(yearNote(years[0]), "1 payment");
});

test("a year with no money is not listed", () => {
  assert.deepEqual(yearsPaid([payment({ status: "pending", estimatedAmount: 50 })], []), []);
});

test("the admin's month bars get their folded months back", () => {
  const B = archive({ uid: "B", total: 60, count: 1, months: { 2: { total: 60, count: 1 } } });
  const bars = withArchivedMonths(
    [
      { year: 2026, month: 2, total: 10, count: 1 },
      { year: 2026, month: 3, total: 0, count: 0 },
      { year: 2027, month: 2, total: 5, count: 1 },
    ],
    [A_2026, B]
  );
  assert.deepEqual(
    bars.map((b) => [b.month, b.year, b.total, b.count]),
    [
      [2, 2026, 170, 3],
      [3, 2026, 0, 0],
      [2, 2027, 5, 1], // another year's February is not touched
    ]
  );
  assert.deepEqual(archivedInMonth([A_2026, B], { year: 2026, month: 2 }), { total: 160, count: 2 });
});

test("small helpers", () => {
  assert.equal(earlierYear(null, 2026), 2026);
  assert.equal(earlierYear(2027, null), 2027);
  assert.equal(earlierYear(2027, 2025), 2025);
  assert.equal(earlierYear(null, null), null);
  assert.deepEqual(yearsOf([{ year: 2026, month: 11 }, { year: 2027, month: 1 }, { year: 2026, month: 12 }]), [2026, 2027]);
  assert.match(foldedMonthNote(1, "₹60"), /^1 payment \(₹60\) from this month is older/);
  assert.match(foldedMonthNote(3, "₹160"), /are older .* they are not listed/);
});
