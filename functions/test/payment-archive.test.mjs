/**
 * Folding old payments into yearly totals.
 *
 * Payments are the one thing the retention sweep never deletes outright. What
 * it does instead — add them up, per person, per year, then remove them — is
 * arithmetic on money, so it is tested here without Firestore. The emulator
 * suite (tests/payments.test.mjs) runs the real sweep.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  archiveFrom,
  archiveId,
  emptyArchive,
  foldInto,
  groupForArchive,
  isFoldable,
  paidYearMonth,
} from "../lib/payment-archive.js";

const CUTOFF = new Date("2027-12-01T00:00:00Z");

let n = 0;
function paid(uid, amount, iso, extra = {}) {
  n += 1;
  return {
    id: `p${n}`,
    uid,
    status: "paid",
    paidAt: new Date(iso),
    finalAmount: amount,
    settledFromAdvance: false,
    ...extra,
  };
}

test("three payments become one total, and two more add to it", () => {
  // The example this feature was asked for, in its own numbers.
  const first = [
    paid("A", 100, "2026-02-10T06:00:00Z"),
    paid("A", 300, "2026-05-10T06:00:00Z"),
    paid("A", 500, "2026-08-10T06:00:00Z"),
  ];
  const afterFirst = foldInto(emptyArchive("A", 2026), first);
  assert.equal(afterFirst.total, 900);
  assert.equal(afterFirst.count, 3);

  const later = [paid("A", 50, "2026-11-02T06:00:00Z"), paid("A", 200, "2026-11-20T06:00:00Z")];
  const afterSecond = foldInto(afterFirst, later);
  assert.equal(afterSecond.total, 1150);
  assert.equal(afterSecond.count, 5);

  // The first total was not changed in place.
  assert.equal(afterFirst.total, 900);
});

test("the months are kept too, so a folded year still draws its bars", () => {
  const archive = foldInto(emptyArchive("A", 2026), [
    paid("A", 100, "2026-02-10T06:00:00Z"),
    paid("A", 40, "2026-02-20T06:00:00Z"),
    paid("A", 500, "2026-08-10T06:00:00Z"),
  ]);
  assert.deepEqual(archive.months, {
    2: { total: 140, count: 2 },
    8: { total: 500, count: 1 },
  });
});

test("what came off an advance is earned money, and is also counted apart", () => {
  const archive = foldInto(emptyArchive("A", 2026), [
    paid("A", 1000, "2026-03-01T06:00:00Z", { settledFromAdvance: true }),
    paid("A", 500, "2026-03-02T06:00:00Z"),
  ]);
  assert.equal(archive.total, 1500);
  assert.equal(archive.fromAdvance, 1000);
});

test("only paid, dated, owned payments older than the cutoff fold", () => {
  assert.equal(isFoldable(paid("A", 100, "2026-01-01T00:00:00Z"), CUTOFF), true);

  // Money still owed is never folded, however old.
  assert.equal(isFoldable(paid("A", 100, "2026-01-01T00:00:00Z", { status: "pending" }), CUTOFF), false);
  // Not old enough yet.
  assert.equal(isFoldable(paid("A", 100, "2027-12-01T00:00:01Z"), CUTOFF), false);
  // The cutoff itself is "not older than".
  assert.equal(isFoldable(paid("A", 100, "2027-12-01T00:00:00Z"), CUTOFF), false);
  // No date, or nobody's: left alone where an admin can see it.
  assert.equal(isFoldable(paid("A", 100, "2026-01-01T00:00:00Z", { paidAt: null }), CUTOFF), false);
  assert.equal(isFoldable(paid("", 100, "2026-01-01T00:00:00Z"), CUTOFF), false);
});

test("the year is Dhaka's year, not UTC's", () => {
  // 31 Dec 19:00 UTC is 1 Jan 01:00 in Dhaka.
  assert.deepEqual(paidYearMonth(new Date("2026-12-31T19:00:00Z")), { year: 2027, month: 1 });
  // 31 Dec 17:00 UTC is still 23:00 on the 31st in Dhaka.
  assert.deepEqual(paidYearMonth(new Date("2026-12-31T17:00:00Z")), { year: 2026, month: 12 });
});

test("payments are grouped per person per year", () => {
  const groups = groupForArchive([
    paid("A", 100, "2026-02-10T06:00:00Z"),
    paid("A", 300, "2025-05-10T06:00:00Z"),
    paid("B", 500, "2026-08-10T06:00:00Z"),
    paid("A", 50, "2026-12-31T19:00:00Z"), // 2027 in Dhaka
  ]);
  assert.deepEqual(
    [...groups.keys()].sort(),
    [archiveId("A", 2025), archiveId("A", 2026), archiveId("A", 2027), archiveId("B", 2026)].sort()
  );
  assert.equal(groups.get("A_2026").payments.length, 1);
});

test("a payment is refused by an archive it does not belong in", () => {
  assert.throws(
    () => foldInto(emptyArchive("A", 2026), [paid("B", 100, "2026-02-10T06:00:00Z")]),
    /does not belong/
  );
  assert.throws(
    () => foldInto(emptyArchive("A", 2026), [paid("A", 100, "2025-02-10T06:00:00Z")]),
    /does not belong/
  );
});

test("a stored archive reads back, and junk reads as nothing", () => {
  const stored = foldInto(emptyArchive("A", 2026), [paid("A", 100, "2026-02-10T06:00:00Z")]);
  assert.deepEqual(archiveFrom("A", 2026, JSON.parse(JSON.stringify(stored))), stored);
  assert.deepEqual(archiveFrom("A", 2026, undefined), emptyArchive("A", 2026));
  assert.deepEqual(archiveFrom("A", 2026, { total: "lots", count: -3 }), emptyArchive("A", 2026));
});

test("a missing amount counts the payment but adds no money", () => {
  const archive = foldInto(emptyArchive("A", 2026), [
    paid("A", null, "2026-02-10T06:00:00Z"),
  ]);
  assert.equal(archive.total, 0);
  assert.equal(archive.count, 1);
});
