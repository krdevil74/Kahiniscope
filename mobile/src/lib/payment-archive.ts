/**
 * Yearly payment totals: what is left of a payment once it is more than a
 * year old.
 *
 * Payments are never deleted. Once a paid one is older than the retention
 * window, the weekly sweep adds it to one document per person per year —
 * `paymentArchive/{uid}_{year}` — and removes it (functions/src/payment-archive.ts).
 * So a person's money is in two places:
 *
 *   the last year, payment by payment   →  `payments`
 *   everything older, one total a year  →  `paymentArchive`
 *
 * Every total on screen has to add both, or the figure quietly shrinks every
 * Sunday as another week of history is folded away. This module is where the
 * two are put back together.
 *
 * A year near the line is in both: January's payments folded, December's not
 * yet. Its total is the archive plus whatever of that year is still loose.
 *
 * Pure: no React, no Firebase. Unit tested.
 */

import type { MonthSlot } from "./months.ts";
import type { MonthTotal } from "./payment-history.ts";
import type { Payment } from "./payments.ts";

/** One person's folded year. Months are 1–12. */
export interface ArchivedYear {
  uid: string;
  year: number;
  total: number;
  count: number;
  fromAdvance: number;
  months: Record<number, { total: number; count: number }>;
}

/** One year of somebody's earnings, folded part and loose part together. */
export interface YearPaid {
  year: number;
  /** Everything paid that year. */
  total: number;
  /** How many payments made it up. */
  count: number;
  /** The part of `total` that is now a folded total rather than rows. */
  foldedTotal: number;
  foldedCount: number;
}

const isPaid = (p: Payment): p is Payment & { paidAt: Date } =>
  p.status === "paid" && p.paidAt instanceof Date;

/** Everything ever paid: the loose payments plus every folded year. */
export function paidAllTime(
  payments: readonly Payment[],
  archives: readonly ArchivedYear[]
): { total: number; count: number } {
  let total = 0;
  let count = 0;
  for (const p of payments) {
    // A paid payment with no date was still paid. It cannot be put in a year,
    // but it belongs in "all time".
    if (p.status !== "paid") continue;
    total += p.finalAmount ?? 0;
    count += 1;
  }
  for (const a of archives) {
    total += a.total;
    count += a.count;
  }
  return { total, count };
}

/**
 * Year by year, newest first. Every year that has any money in it, from
 * either side; a year with none is not listed, because "₹0 in 2024" for
 * somebody who joined in 2026 is not a fact about them.
 */
export function yearsPaid(
  payments: readonly Payment[],
  archives: readonly ArchivedYear[]
): YearPaid[] {
  const byYear = new Map<number, YearPaid>();
  const entry = (year: number) => {
    const found = byYear.get(year);
    if (found) return found;
    const fresh: YearPaid = { year, total: 0, count: 0, foldedTotal: 0, foldedCount: 0 };
    byYear.set(year, fresh);
    return fresh;
  };

  for (const a of archives) {
    const e = entry(a.year);
    e.total += a.total;
    e.count += a.count;
    e.foldedTotal += a.total;
    e.foldedCount += a.count;
  }
  for (const p of payments) {
    if (!isPaid(p)) continue;
    const e = entry(p.paidAt.getFullYear());
    e.total += p.finalAmount ?? 0;
    e.count += 1;
  }

  return [...byYear.values()].sort((a, b) => b.year - a.year);
}

/** What the folded totals hold for one month, across everybody given. */
export function archivedInMonth(
  archives: readonly ArchivedYear[],
  slot: MonthSlot
): { total: number; count: number } {
  let total = 0;
  let count = 0;
  for (const a of archives) {
    if (a.year !== slot.year) continue;
    const m = a.months[slot.month];
    if (!m) continue;
    total += m.total;
    count += m.count;
  }
  return { total, count };
}

/**
 * The admin's month bars with the folded months added back.
 *
 * Without this a month more than a year old reads as nothing paid — the
 * aggregation only sees the payments still loose — when in fact the money is
 * all there, one level up.
 */
export function withArchivedMonths(
  totals: readonly MonthTotal[],
  archives: readonly ArchivedYear[]
): MonthTotal[] {
  if (archives.length === 0) return [...totals];
  return totals.map((t) => {
    const folded = archivedInMonth(archives, t);
    if (folded.count === 0 && folded.total === 0) return t;
    return { ...t, total: t.total + folded.total, count: t.count + folded.count };
  });
}

/** The earlier of two years, either of which may be unknown. */
export function earlierYear(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

/** The years a set of months touches, for asking for their folded totals. */
export function yearsOf(months: readonly MonthSlot[]): number[] {
  return [...new Set(months.map((m) => m.year))].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

/** Under a year's total: how many payments, and how many are now one line. */
export function yearNote(year: YearPaid): string {
  const payments = `${year.count} ${year.count === 1 ? "payment" : "payments"}`;
  if (year.foldedCount === 0) return payments;
  if (year.foldedCount === year.count) {
    return `${payments}, kept as one total — payments older than a year are added up rather than listed`;
  }
  return `${payments} · ${year.foldedCount} older than a year, kept as one total`;
}

/** Under an admin's open month, when part of it is a folded total. */
export function foldedMonthNote(count: number, amount: string): string {
  return `${count} ${count === 1 ? "payment" : "payments"} (${amount}) from this month ${
    count === 1 ? "is" : "are"
  } older than a year and kept only in each person's yearly total, so ${
    count === 1 ? "it is" : "they are"
  } not listed here.`;
}
