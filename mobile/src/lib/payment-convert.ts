/**
 * Reading payment-shaped things back out of Firestore.
 *
 * Kept apart from payments.ts so the arithmetic there stays free of Firestore
 * types and can be tested on its own, and apart from data.ts so the
 * converters for one feature sit together.
 */

import type { DocumentData, DocumentSnapshot, QueryDocumentSnapshot } from "firebase/firestore";

import { toDate, toId, toNumber, toStringOrNull } from "./convert.ts";
import { EMPTY_RATES, type Rates, type TaskStatus } from "./model.ts";
import type { ArchivedYear } from "./payment-archive.ts";
import type { PaymentProof } from "./payment-proof.ts";
import type { Advance, Payment, PaymentStatus, PayUnit } from "./payments.ts";

const UNITS: PayUnit[] = [
  "voice-character",
  "voice-narration",
  "sound-design",
  "cover",
  "manual",
];

/**
 * A task written before the review flow existed carries only `done`. It meant
 * "the work is accepted" then, which is what `approved` means now — so that
 * is what it reads as, and no migration has to be run against live data.
 */
export function taskStatusFrom(status: unknown, done: unknown): TaskStatus {
  if (status === "open" || status === "submitted" || status === "approved" || status === "paid") {
    return status;
  }
  return done === true ? "approved" : "open";
}

/** A number that is a rate, or null. Zero is not a rate; it is "unpaid". */
function rate(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

export function ratesFrom(value: unknown): Rates {
  if (!value || typeof value !== "object") return EMPTY_RATES;
  const d = value as Record<string, unknown>;
  return {
    voiceCharacter: rate(d.voiceCharacter),
    voiceNarration: rate(d.voiceNarration),
    soundDesign: rate(d.soundDesign),
    cover: rate(d.cover),
  };
}

function amount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function toPayment(snap: QueryDocumentSnapshot<DocumentData>): Payment {
  const d = snap.data();
  const unit = UNITS.includes(d.unit as PayUnit) ? (d.unit as PayUnit) : "manual";
  return {
    id: snap.id,
    taskId: d.taskId ?? "",
    uid: d.uid ?? "",
    // Read the same two shapes the task converter reads. Payments written
    // before this was fixed carry the task's DocumentReference rather than an
    // id, and they have to keep working — the episode title on a member's own
    // payment row is not worth a migration.
    episodeId: toId(d.episodeId),
    taskType: d.taskType ?? "",
    status: (d.status === "paid" ? "paid" : "pending") as PaymentStatus,
    unit,
    quantity: amount(d.quantity),
    rate: rate(d.rate),
    estimatedAmount: amount(d.estimatedAmount),
    finalAmount: amount(d.finalAmount),
    recordingMinutes: amount(d.recordingMinutes),
    wordCount: amount(d.wordCount),
    comment: toStringOrNull(d.comment),
    approvedAt: toDate(d.approvedAt),
    paidAt: toDate(d.paidAt),
    settledFromAdvance: d.settledFromAdvance === true,
    workAmount: amount(d.workAmount),
    // Absent on every payment written before screenshots existed, which reads
    // correctly as "there was never one".
    proofAttachedAt: toDate(d.proofAttachedAt),
    proofExpiresAt: toDate(d.proofExpiresAt),
  };
}

/**
 * The screenshot itself, read only when somebody taps the download. The bytes
 * are the whole point of the document, so nothing here is loaded speculatively.
 */
export function toProof(snap: DocumentSnapshot<DocumentData>): PaymentProof | null {
  const d = snap.data();
  if (!d || typeof d.data !== "string" || !d.data) return null;
  return {
    paymentId: snap.id,
    uid: d.uid ?? "",
    data: d.data,
    contentType: typeof d.contentType === "string" ? d.contentType : "image/jpeg",
    byteSize: toNumber(d.byteSize),
    uploadedAt: toDate(d.uploadedAt),
    expiresAt: toDate(d.expiresAt),
  };
}

export function toAdvance(snap: QueryDocumentSnapshot<DocumentData>): Advance {
  const d = snap.data();
  return {
    id: snap.id,
    uid: d.uid ?? "",
    amount: toNumber(d.amount),
    note: toStringOrNull(d.note),
    createdAt: toDate(d.createdAt),
  };
}

/**
 * One person's folded year — payments older than a year, added up by the
 * retention sweep. Written by the server only; read defensively anyway, since
 * a figure here is all that is left of the payments behind it.
 */
export function toArchivedYear(snap: QueryDocumentSnapshot<DocumentData>): ArchivedYear {
  const d = snap.data();
  const months: ArchivedYear["months"] = {};
  const raw = (d.months ?? {}) as Record<string, { total?: unknown; count?: unknown }>;
  for (const [key, value] of Object.entries(raw)) {
    const month = Number(key);
    if (!Number.isInteger(month) || month < 1 || month > 12) continue;
    months[month] = { total: amount(value?.total) ?? 0, count: amount(value?.count) ?? 0 };
  }
  return {
    uid: typeof d.uid === "string" ? d.uid : "",
    year: typeof d.year === "number" ? d.year : 0,
    total: amount(d.total) ?? 0,
    count: amount(d.count) ?? 0,
    fromAdvance: amount(d.fromAdvance) ?? 0,
    months,
  };
}
