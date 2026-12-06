/**
 * Payments are never deleted. Old ones are folded into one total per person
 * per year.
 *
 * Everything else in this database is kept for a year and then deleted
 * (functions/src/retention.ts). Money is the exception. What somebody was paid
 * in 2026 is something they may need in 2028 — for tax, for a dispute, or just
 * to know — and "we deleted it" is not an answer anybody should get.
 *
 * Keeping every payment for ever is not the answer either: hundreds of small
 * documents a year, read by every total on both sides of the app. So once a
 * paid payment is older than the retention window it is **folded**:
 *
 *   Artist A, paid 100, 300, 500 in 2026, now all older than a year
 *     → paymentArchive/A_2026  { total: 900, count: 3 }   and the three go
 *
 *   A few days later 50 and 200 from 2026 cross the line too
 *     → paymentArchive/A_2026  { total: 1150, count: 5 }  and those two go
 *
 * One document per person per year, whatever the volume. It also carries the
 * same figures month by month, which costs twelve small numbers and keeps the
 * admin's month-by-month chart honest for years whose payments have been
 * folded.
 *
 * The rules that matter:
 *
 *  - **Only paid payments fold.** A pending one is money still owed. It stays
 *    exactly as it is, however old, until somebody pays it.
 *  - **The year is the year it was paid, in Dhaka.** The same wall calendar the
 *    rest of the app reads. A payment made at 01:00 on 1 January Dhaka time is
 *    in the new year even though it is still the 31st in UTC.
 *  - **Adding and deleting happen in one transaction.** The archive is read,
 *    every payment is read again, the total is written and the payments are
 *    deleted — all or nothing. A payment the transaction cannot find has been
 *    folded already, so it is skipped rather than counted twice. Two sweeps
 *    racing each other, or a retry after a crash, cannot inflate a total.
 *
 * Pure parts first, unit tested; the Firestore part after.
 */

import {
  getFirestore,
  Timestamp,
  FieldValue,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";

import { dhakaParts, TIME_ZONE } from "./escalation/decide";

export const ARCHIVE = "paymentArchive";

/** Payments read per page, and the most folded into one transaction. */
export const FOLD_PAGE_SIZE = 200;

/**
 * A ceiling on one sweep. Reaching it is not an error: next week's sweep
 * carries on from where this one stopped.
 */
export const MAX_FOLDS_PER_SWEEP = 5_000;

/** One person's year, as stored. Month keys are "1" to "12". */
export interface ArchivedYear {
  uid: string;
  year: number;
  /** Rupees actually paid that year, across every folded payment. */
  total: number;
  /** How many payments were folded into it. */
  count: number;
  /** The part of `total` that was settled from an advance. */
  fromAdvance: number;
  months: Record<string, { total: number; count: number }>;
}

/** The least of a payment this module needs to decide anything. */
export interface FoldablePayment {
  id: string;
  uid: string;
  status: string;
  paidAt: Date | null;
  finalAmount: number | null;
  settledFromAdvance: boolean;
}

export function archiveId(uid: string, year: number): string {
  return `${uid}_${year}`;
}

function amountOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Whether a payment is old enough, and settled enough, to fold.
 *
 * Paid, with a date, before the cutoff, and belonging to somebody. A payment
 * with no `uid` is a broken record; folding it would put money in an archive
 * nobody can read, so it is left where an admin can see it.
 */
export function isFoldable(payment: FoldablePayment, cutoff: Date): boolean {
  return (
    payment.status === "paid" &&
    payment.paidAt instanceof Date &&
    !Number.isNaN(payment.paidAt.getTime()) &&
    payment.paidAt.getTime() < cutoff.getTime() &&
    typeof payment.uid === "string" &&
    payment.uid.length > 0
  );
}

/** Year and month (1–12) a payment was paid in, on the Dhaka calendar. */
export function paidYearMonth(
  paidAt: Date,
  timeZone: string = TIME_ZONE
): { year: number; month: number } {
  const { year, month } = dhakaParts(paidAt, timeZone);
  return { year, month };
}

/** An archive with nothing in it yet. */
export function emptyArchive(uid: string, year: number): ArchivedYear {
  return { uid, year, total: 0, count: 0, fromAdvance: 0, months: {} };
}

/** Reads a stored archive back, tolerating anything missing. */
export function archiveFrom(uid: string, year: number, data: DocumentData | undefined): ArchivedYear {
  if (!data) return emptyArchive(uid, year);
  const months: ArchivedYear["months"] = {};
  const raw = (data.months ?? {}) as Record<string, { total?: unknown; count?: unknown }>;
  for (const [key, value] of Object.entries(raw)) {
    months[key] = { total: amountOf(value?.total), count: amountOf(value?.count) };
  }
  return {
    uid,
    year,
    total: amountOf(data.total),
    count: amountOf(data.count),
    fromAdvance: amountOf(data.fromAdvance),
    months,
  };
}

/**
 * The archive after these payments are added to it. Pure: the input is not
 * changed. Every payment given must belong to this person and this year — the
 * caller groups them first with `groupForArchive`.
 */
export function foldInto(
  archive: ArchivedYear,
  payments: readonly FoldablePayment[],
  timeZone: string = TIME_ZONE
): ArchivedYear {
  const next: ArchivedYear = {
    ...archive,
    months: Object.fromEntries(
      Object.entries(archive.months).map(([k, v]) => [k, { ...v }])
    ),
  };

  for (const payment of payments) {
    if (!payment.paidAt) continue;
    const { year, month } = paidYearMonth(payment.paidAt, timeZone);
    if (payment.uid !== archive.uid || year !== archive.year) {
      throw new Error(
        `Payment ${payment.id} (${payment.uid}, ${year}) does not belong in ${archiveId(archive.uid, archive.year)}.`
      );
    }

    const amount = amountOf(payment.finalAmount);
    next.total += amount;
    next.count += 1;
    if (payment.settledFromAdvance) next.fromAdvance += amount;

    const key = String(month);
    const slot = next.months[key] ?? { total: 0, count: 0 };
    next.months[key] = { total: slot.total + amount, count: slot.count + 1 };
  }

  return next;
}

/** Payments grouped by the archive document each belongs in. */
export function groupForArchive(
  payments: readonly FoldablePayment[],
  timeZone: string = TIME_ZONE
): Map<string, { uid: string; year: number; payments: FoldablePayment[] }> {
  const groups = new Map<string, { uid: string; year: number; payments: FoldablePayment[] }>();
  for (const payment of payments) {
    if (!payment.paidAt) continue;
    const { year } = paidYearMonth(payment.paidAt, timeZone);
    const id = archiveId(payment.uid, year);
    const group = groups.get(id) ?? { uid: payment.uid, year, payments: [] };
    group.payments.push(payment);
    groups.set(id, group);
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Firestore
// ---------------------------------------------------------------------------

function toFoldable(id: string, d: DocumentData): FoldablePayment {
  const paidAt = d.paidAt instanceof Timestamp ? d.paidAt.toDate() : null;
  return {
    id,
    uid: typeof d.uid === "string" ? d.uid : "",
    status: typeof d.status === "string" ? d.status : "",
    paidAt,
    finalAmount: typeof d.finalAmount === "number" ? d.finalAmount : null,
    settledFromAdvance: d.settledFromAdvance === true,
  };
}

/**
 * Folds one group into its archive, in one transaction. Returns how many
 * payments were actually folded — fewer than given if another sweep got to
 * some of them first.
 */
async function foldGroup(
  uid: string,
  year: number,
  ids: readonly string[],
  cutoff: Date
): Promise<number> {
  const db = getFirestore();
  const archiveRef = db.collection(ARCHIVE).doc(archiveId(uid, year));
  const paymentRefs = ids.map((id) => db.collection("payments").doc(id));

  return db.runTransaction(async (tx) => {
    const [archiveSnap, ...paymentSnaps] = await tx.getAll(archiveRef, ...paymentRefs);

    // Read again inside the transaction: only what still exists, and still
    // qualifies, is added. This is what makes a retry harmless.
    const still = paymentSnaps
      .filter((snap) => snap.exists)
      .map((snap) => toFoldable(snap.id, snap.data() as DocumentData))
      .filter((p) => isFoldable(p, cutoff) && p.uid === uid && paidYearMonth(p.paidAt as Date).year === year);

    if (still.length === 0) return 0;

    const folded = foldInto(archiveFrom(uid, year, archiveSnap.data()), still);

    tx.set(archiveRef, {
      ...folded,
      updatedAt: FieldValue.serverTimestamp(),
    });

    for (const payment of still) {
      tx.delete(db.collection("payments").doc(payment.id));
      // The screenshot went after thirty days; this clears anything a failed
      // proof sweep left behind, so nothing points at a payment that is gone.
      tx.delete(db.collection("paymentProofs").doc(payment.id));
    }

    return still.length;
  });
}

export interface FoldSummary {
  folded: number;
  archives: number;
  cutoff: string;
  capped: boolean;
}

/**
 * Folds every paid payment older than `cutoff`. Separated from the schedule so
 * a test can run it with a clock of its choosing.
 */
export async function runPaymentFold(cutoff: Date): Promise<FoldSummary> {
  const db = getFirestore();
  const stamp = Timestamp.fromDate(cutoff);
  const touched = new Set<string>();
  let folded = 0;
  let last: QueryDocumentSnapshot | null = null;

  // `paidAt` alone, the single-field index every field already has. A pending
  // payment has a null `paidAt` and never matches; the status is still checked
  // on each document, because a payment with a date is not trusted to be paid
  // just because it has one.
  while (folded < MAX_FOLDS_PER_SWEEP) {
    let query = db
      .collection("payments")
      .where("paidAt", "<", stamp)
      .orderBy("paidAt", "asc")
      .limit(FOLD_PAGE_SIZE);
    if (last) query = query.startAfter(last);

    const snap = await query.get();
    if (snap.empty) break;
    last = snap.docs[snap.docs.length - 1];

    const candidates = snap.docs
      .map((doc) => toFoldable(doc.id, doc.data()))
      .filter((p) => isFoldable(p, cutoff));

    for (const [id, group] of groupForArchive(candidates)) {
      const n = await foldGroup(
        group.uid,
        group.year,
        group.payments.map((p) => p.id),
        cutoff
      );
      if (n > 0) touched.add(id);
      folded += n;
    }

    if (snap.size < FOLD_PAGE_SIZE) break;
  }

  const summary: FoldSummary = {
    folded,
    archives: touched.size,
    cutoff: cutoff.toISOString(),
    capped: folded >= MAX_FOLDS_PER_SWEEP,
  };
  logger.info("Payment fold finished", summary as unknown as Record<string, unknown>);
  return summary;
}
