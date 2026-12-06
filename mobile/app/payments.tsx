/**
 * Money: what has been paid, and what is waiting.
 *
 * Two screens behind one route, because the question each side is asking is
 * different. An admin is asking "what do I owe, and to whom" — a queue of
 * approvals with a figure to confirm. A member is asking "what have I made"
 * — a total that is real, and a separate one that is only arithmetic.
 *
 * Those two totals are never added together anywhere in this file. Paid is
 * money that exists; pending is a rate multiplied by a quantity, and the
 * admin has not agreed to it yet.
 */

import { useMemo, useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { useRouter } from "expo-router";

import { AppShell } from "../src/components/AppShell";
import { AppText } from "../src/components/AppText";
import { KeyboardScroll } from "../src/components/KeyboardScroll";
import { Block } from "../src/components/Block";
import { Bounded } from "../src/components/Bounded";
import { Avatar } from "../src/components/Avatar";
import { Button } from "../src/components/Button";
import { Card } from "../src/components/Card";
import { EmptyState } from "../src/components/EmptyState";
import { MemberHeader } from "../src/components/MemberHeader";
import { Note } from "../src/components/Note";
import { MemberTabs } from "../src/components/MemberTabs";
import { PaidStamp } from "../src/components/PaidStamp";
import { PaymentInsights } from "../src/components/PaymentInsights";
import { ProofAttach, ProofDownload, ProofNote } from "../src/components/PaymentProof";
import { Ribbon, RibbonInfo } from "../src/components/Ribbon";
import { SectionCaption } from "../src/components/SectionCaption";
import { useSession } from "../src/lib/auth";
import {
  indexBy,
  useArchivedYears,
  useEarliestArchivedYear,
  useEarliestPaidYear,
  useEpisodes,
  useMonthlyPaidTotals,
  useNow,
  usePaidInMonth,
  usePaymentArchive,
  usePayments,
  usePendingPayments,
  useTeam,
  WINDOW_READ_LIMIT,
} from "../src/lib/data";
import { MonthlyPaidChart } from "../src/components/MonthlyPaidChart";
import { YearFilter } from "../src/components/MonthFilter";
import {
  addedUpHereNote,
  countOf,
  lastMonths,
  monthSummary,
  monthsOfYear,
  monthUnreadable,
  paidHeroLabel,
  paidHeroNote,
  pendingSummary,
  sameMonth,
  sumOf,
  yearsFrom,
  type MonthSlot,
} from "../src/lib/payment-history.ts";
import {
  archivedInMonth,
  earlierYear,
  foldedMonthNote,
  paidAllTime,
  withArchivedMonths,
  yearNote,
  yearsOf,
  yearsPaid,
} from "../src/lib/payment-archive.ts";
import { byName } from "../src/lib/assign";
import { episodeLabel } from "../src/lib/format.ts";
import type { Episode } from "../src/lib/model";
import {
  breakdownOf,
  ESTIMATE_DISCLAIMER,
  money,
  moreLabel,
  PAGE_SIZE,
  owedByPerson,
  pageOf,
  type Payment,
  type PersonOwed,
} from "../src/lib/payments.ts";
import { markPaymentPaid, paidToast } from "../src/lib/review-actions.ts";
import { useToast } from "../src/lib/toast";
import { colors, flavours, fontFamily, radii, spacing, MIN_TAP_TARGET } from "../src/theme/tokens";
import { type } from "../src/theme/typography";

export default function Payments() {
  const { isAdmin } = useSession();
  return isAdmin ? <AdminPayments /> : <MemberPayments />;
}

// ---------------------------------------------------------------------------
// The admin's side: a queue with a figure to confirm
// ---------------------------------------------------------------------------

function AdminPayments() {
  const router = useRouter();
  const toast = useToast();
  const now = useNow();
  const { isAdmin } = useSession();

  // Three bounded queries instead of the whole collection. What this screen
  // costs to open no longer grows with the number of payments ever made — see
  // lib/payment-history.ts.
  const { data: pendingRaw } = usePendingPayments(isAdmin);
  const { data: team } = useTeam(isAdmin);
  const { data: episodes } = useEpisodes(isAdmin);

  const byUid = useMemo(() => indexBy(team, (m) => m.uid), [team]);
  const byEpisode = useMemo(() => indexBy(episodes, (e) => e.id), [episodes]);

  // One request per person, A to Z by name so a person is found where the eye
  // expects them. Their tasks inside it run oldest first.
  const nameOf = (uid: string) => ({ name: byUid.get(uid)?.name ?? "" });
  const pending = useMemo(
    () => owedByPerson(pendingRaw).sort((a, b) => byName(nameOf(a.uid), nameOf(b.uid))),
    [pendingRaw, byUid]
  );
  const owed = pending.reduce((sum, person) => sum + person.estimated, 0);

  /** The queue is folded away by default — it is a panel, not the page. */
  const [queueOpen, setQueueOpen] = useState(false);

  /**
   * Which of the two questions is live, and so which block is loud.
   *
   * The member's Summary has exactly one raw-fill block on it, and that
   * restraint is the reason it lands: a screen where everything shouts says
   * nothing. This screen asks two questions of roughly equal weight, so the
   * loud one is whichever is actually the admin's job right now — the queue
   * while somebody is owed, and what has gone out once nobody is.
   */
  const owing = pending.length > 0;

  // The chart: a rolling twelve months, or one calendar year if the admin
  // picks one.
  const [year, setYear] = useState<number | null>(null);
  const [selected, setSelected] = useState<MonthSlot | null>(null);
  // The first year anything was paid: the oldest loose payment, or the oldest
  // folded year if the payments from before it have been added up already.
  const earliestLoose = useEarliestPaidYear(isAdmin);
  const earliestFolded = useEarliestArchivedYear(isAdmin);
  const earliestYear = earlierYear(earliestLoose, earliestFolded);
  const years = useMemo(() => yearsFrom(earliestYear, now), [earliestYear, now]);

  const months = useMemo(
    () => (year === null ? lastMonths(now) : monthsOfYear(year, now)),
    [year, now]
  );
  const {
    data: looseTotals,
    loading: totalsLoading,
    error: totalsError,
    degraded,
    partial,
    reload: reloadTotals,
  } = useMonthlyPaidTotals(months, isAdmin);

  // Payments older than a year are no longer documents of their own — each
  // person's are one total a year, month by month. Added back here so a
  // folded month draws the bar it always drew, not an empty one.
  const archives = useArchivedYears(useMemo(() => yearsOf(months), [months]), isAdmin);
  const totals = useMemo(() => withArchivedMonths(looseTotals, archives), [looseTotals, archives]);
  const foldedInSelected = selected ? archivedInMonth(archives, selected) : { total: 0, count: 0 };

  // Only the month on screen is ever fetched as documents.
  const {
    data: monthPayments,
    loading: monthLoading,
    error: monthError,
    reload: reloadMonth,
  } = usePaidInMonth(selected, isAdmin);
  const [monthShown, setMonthShown] = useState(PAGE_SIZE);
  const monthSorted = useMemo(
    () => [...monthPayments].sort((a, b) => byName(nameOf(a.uid), nameOf(b.uid))),
    [monthPayments, byUid]
  );
  const monthPage = pageOf(monthSorted, monthShown);
  const monthTotal =
    monthPayments.reduce((sum, p) => sum + (p.finalAmount ?? 0), 0) + foldedInSelected.total;
  const monthCount = monthPayments.length + foldedInSelected.count;

  function pickMonth(slot: MonthSlot) {
    // Tapping the open month closes it, so the chart is never a trap.
    setSelected((current) => (sameMonth(current, slot) ? null : slot));
    setMonthShown(PAGE_SIZE);
  }

  /** Paying something moves it out of the queue and into a month. */
  function afterPaid(name: string, amount: number) {
    toast(paidToast(name, money(amount)));
    reloadTotals();
    reloadMonth();
  }

  return (
    <AppShell
      title="Payments"
      subtitle={pendingSummary(pending.length, money(owed))}
      activeTab="payments"
    >
      <View style={{ padding: spacing.screen, gap: spacing.cardsTight }}>
        {/* ---- Panel one: what is owed ---------------------------------- */}
        {/* Pink while somebody is owed, because that is what pink is for, and
            quiet mint when nobody is — the screen is loud only when there is
            work in it. The figure is how many people are waiting rather than
            what they come to: the amount is an estimate until an admin agrees
            it, and an estimate does not get the hero. */}
        <Block
          label="Payment pending"
          value={String(pending.length)}
          note={
            owing
              ? `${money(owed)} estimated · tap to ${queueOpen ? "hide" : "work through them"}`
              : "Nothing waiting to be paid"
          }
          flavour={owing ? "attention" : "money"}
          loud={owing}
          onPress={owing ? () => setQueueOpen((v) => !v) : undefined}
          accessibilityLabel={`${pendingSummary(pending.length, money(owed))}. ${
            queueOpen ? "Hide" : "Show"
          } the queue`}
          accessibilityState={{ expanded: queueOpen }}
          right={
            owing ? (
              <AppText
                style={{
                  fontFamily: fontFamily.monoSemibold,
                  fontSize: 13,
                  lineHeight: 15,
                  color: flavours.attention.onFill,
                }}
              >
                {queueOpen ? "▴" : "▾"}
              </AppText>
            ) : null
          }
        />

        {/* One card per person, only once asked for. */}
        {queueOpen
          ? pending.map((person) => (
              <PendingCard
                key={person.uid}
                person={person}
                name={byUid.get(person.uid)?.name ?? "Somebody"}
                balance={byUid.get(person.uid)?.balance ?? 0}
                byEpisode={byEpisode}
                now={now}
                onPaid={(amount) => afterPaid(byUid.get(person.uid)?.name ?? "them", amount)}
                onError={(message) => toast(message)}
                onOpenPerson={() => router.push(`/person/${person.uid}`)}
              />
            ))
          : null}

        {/* ---- Panel two: what has gone out ----------------------------- */}
        {/* The money that exists, in the raw mint the member's "earned, all
            time" block is drawn in — the same fact from the other side of the
            payment. It is the one figure on this screen that is not an
            estimate of anything — so it takes the loud block on the days
            nobody is owed, and stands down to the soft one while the queue
            has somebody in it. When it could not be added up it goes quiet
            whatever else is true: a figure of zero is a claim about the
            money, and this would be a claim about the connection. */}
        <Block
          label={paidHeroLabel(months)}
          value={totalsError ? "—" : money(sumOf(totals))}
          note={paidHeroNote(countOf(totals), totalsError !== null)}
          flavour={totalsError ? "attention" : "money"}
          loud={!owing && totalsError === null}
        />

        <Card radius={radii.card} style={{ paddingVertical: 14, paddingHorizontal: 15, gap: 12 }}>
          <View style={{ gap: 3 }}>
            <SectionCaption>Month by month</SectionCaption>
            {/* Said once, under the heading: a bar chart on a phone does not
                look tappable until somebody tells you it is. */}
            <AppText style={[type.metaXSmall, { color: colors.faint }]}>
              {selected ? "Tap the month again to close it" : "Tap a month to list what went out"}
            </AppText>
          </View>

          {/* The figures are right but they did not come from the index.
              Said here rather than swallowed: a number is only as good as
              where it came from — and said in pink, which is this palette's
              one colour for something wanting attention. */}
          {degraded ? <Note>{addedUpHereNote(partial, WINDOW_READ_LIMIT)}</Note> : null}

          {/* Mint, because this panel is money — the one job that colour has
              in this palette, and the same mint the dashboard's Done tile and
              the member's earnings block are drawn in. */}
          <YearFilter
            years={years}
            selected={year}
            flavour="money"
            onSelect={(next) => {
              setYear(next);
              setSelected(null);
            }}
          />

          <MonthlyPaidChart
            totals={totals}
            selected={selected}
            loading={totalsLoading}
            error={totalsError}
            onSelect={pickMonth}
            onRetry={reloadTotals}
          />
        </Card>

        {/* The month's own payments, fetched only when a month is open. */}
        {selected ? (
          <>
            <SectionCaption>
              {monthError
                ? monthUnreadable(selected)
                : monthSummary(selected, monthCount, money(monthTotal))}
            </SectionCaption>

            {/* Part of this month is only a total now. Said, so the list
                being shorter than the heading is not a mystery. */}
            {foldedInSelected.count > 0 ? (
              <AppText style={[type.metaXSmall, { color: colors.faint, paddingHorizontal: 4 }]}>
                {foldedMonthNote(foldedInSelected.count, money(foldedInSelected.total))}
              </AppText>
            ) : null}

            {monthLoading && monthPayments.length === 0 ? (
              <AppText style={[type.metaXSmall, { color: colors.faint, paddingHorizontal: 4 }]}>
                Loading that month…
              </AppText>
            ) : null}

            {!monthLoading && monthPayments.length === 0 && foldedInSelected.count === 0 ? (
              monthError ? (
                <EmptyState
                  title="That month would not load"
                  detail="Nothing has been lost — the list could not be fetched. Close the month and open it again to retry."
                />
              ) : (
                <EmptyState
                  title="Nothing paid that month"
                  detail="Pick another bar, or a different year."
                />
              )
            ) : null}

            {monthPage.shown.map((payment) => (
              <PaymentRow
                key={payment.id}
                payment={payment}
                episode={byEpisode.get(payment.episodeId)}
                name={byUid.get(payment.uid)?.name ?? "Somebody"}
                now={now}
                canAttach
              />
            ))}

            {monthPage.hasMore ? (
              <Button
                label={moreLabel(monthPage.hidden)}
                variant="quiet"
                style={{ borderColor: colors.hairlineStrong }}
                onPress={() => setMonthShown((n) => n + PAGE_SIZE)}
              />
            ) : null}
          </>
        ) : null}

        {/* ---- Panel three: questions of what has gone out ------------- */}
        <PaymentInsights byUid={byUid} byEpisode={byEpisode} years={years} now={now} />

        {/* Only when the screen actually knows there is nothing: an error is
            not an empty operation. */}
        {pending.length === 0 && totals.length === 0 && !totalsLoading && !totalsError ? (
          <EmptyState
            title="No payments yet"
            detail="A payment opens when you approve somebody's work from the review queue on the Board."
          />
        ) : null}
      </View>
    </AppShell>
  );
}

function PendingCard({
  person,
  name,
  balance,
  byEpisode,
  now,
  onPaid,
  onError,
  onOpenPerson,
}: {
  person: PersonOwed;
  name: string;
  balance: number;
  byEpisode: Map<string, Episode>;
  now: Date;
  onPaid: (amount: number) => void;
  onError: (message: string) => void;
  onOpenPerson: () => void;
}) {
  // One field per task, pre-filled with its estimate, because most of the
  // time that is the figure — but a field and not a label, because the whole
  // point is that the admin decides. Kept per task rather than as one total
  // so each payment record still says what that piece of work was paid.
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const amountFor = (payment: Payment) =>
    amounts[payment.id] ?? (payment.estimatedAmount === null ? "" : String(payment.estimatedAmount));
  const values = person.payments.map((payment) => {
    const raw = amountFor(payment);
    const value = Number(raw);
    return raw.trim() !== "" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  });
  const valid = values.every((value) => value !== null);
  const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);

  async function pay() {
    if (!valid || busy) return;
    setBusy(true);
    let paid = 0;
    try {
      // One after another, so a failure part-way leaves a clear line: what
      // was marked has left the queue, and what is left on the card was not.
      for (const [i, payment] of person.payments.entries()) {
        await markPaymentPaid(payment.id, values[i] as number);
        paid += values[i] as number;
      }
      onPaid(paid);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "That did not save.";
      onError(paid > 0 ? `${money(paid)} marked paid, the rest did not save — ${reason}` : reason);
      setBusy(false);
    }
  }

  const count = person.payments.length;

  return (
    <Card radius={11} style={{ paddingVertical: 12, paddingHorizontal: 13, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.chips }}>
        <Avatar name={name} size={28} variant="light" />
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText weight="semibold" style={[type.bodySmall]}>{name}</AppText>
          <AppText style={[type.metaXSmall, { color: colors.faint, marginTop: 2 }]}>
            {`${count} approved ${count === 1 ? "task" : "tasks"}`}
          </AppText>
        </View>
        <AppText weight="semibold" style={[type.bodySmall, { fontFamily: fontFamily.monoSemibold }]}>
          {money(total)}
        </AppText>
      </View>

      {/* The breakdown: every task behind the one figure. */}
      <View style={{ gap: 6 }}>
        {person.payments.map((payment) => (
          <PendingLine
            key={payment.id}
            payment={payment}
            episode={byEpisode.get(payment.episodeId)}
            amount={amountFor(payment)}
            onChangeAmount={(text) => setAmounts((current) => ({ ...current, [payment.id]: text }))}
            name={name}
          />
        ))}
      </View>

      <View
        style={{
          flexDirection: "row",
          justifyContent: "space-between",
          paddingHorizontal: 2,
          borderTopWidth: 1,
          borderTopColor: colors.hairlineStrong,
          paddingTop: 8,
        }}
      >
        <AppText weight="semibold" style={[type.bodySmall]}>Total</AppText>
        <AppText weight="semibold" style={[type.bodySmall, { fontFamily: fontFamily.monoSemibold }]}>
          {money(total)}
        </AppText>
      </View>

      {/* If they are carrying an advance, none of this came off it —
          otherwise it would never have reached the queue. Worth saying, since
          the obvious next thought is "haven't I already paid them?". */}
      {balance > 0 ? (
        <AppText style={[type.metaXSmall, { color: colors.faint }]}>
          {`${money(balance)} still advanced to ${name.split(" ")[0]} — this was too big to come off it.`}
        </AppText>
      ) : null}

      <Button
        label={busy ? "Saving…" : valid ? `Mark ${money(total)} paid` : "Fill in every amount"}
        radius={radii.cardSmall}
        disabled={!valid || busy}
        onPress={() => void pay()}
        accessibilityLabel={`Mark ${name} paid ${money(total)}`}
      />

      {/* The screenshot of the transfer, attached where the transfer is being
          recorded — the admin has just made it and has the confirmation open.
          One transfer, so one screenshot, put on every task it paid. It can
          be attached before or after Mark paid; the payment does not wait on
          it, because an evidence step that blocks the money is an evidence
          step people work around. */}
      <ProofAttach payments={person.payments} now={now} />

      <Button
        label="Open their page"
        variant="quiet"
        radius={radii.cardSmall}
        onPress={onOpenPerson}
        style={{ borderColor: colors.hairlineStrong }}
      />
    </Card>
  );
}

/**
 * One task in a person's request: "EP-04 · রক্তমুখী নীলা", then "Voice
 * recording · 12 min × ₹35", any comment, and the subtotal as a field.
 */
function PendingLine({
  payment,
  episode,
  amount,
  onChangeAmount,
  name,
}: {
  payment: Payment;
  episode: Episode | undefined;
  amount: string;
  onChangeAmount: (text: string) => void;
  name: string;
}) {
  const parts = [payment.taskType];
  if (payment.quantity !== null && payment.rate !== null) {
    const noun = payment.unit === "cover" ? "cover" : "min";
    parts.push(`${payment.quantity} ${noun} × ${money(payment.rate)}`);
  } else {
    parts.push("no rate on file");
  }
  if (payment.wordCount !== null) parts.push(`${payment.wordCount.toLocaleString("en-IN")} words`);

  return (
    <View
      style={{
        backgroundColor: colors.surfaceSunken,
        borderRadius: radii.chipLarge,
        paddingVertical: 9,
        paddingHorizontal: 11,
        flexDirection: "row",
        alignItems: "center",
        gap: spacing.chips,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <AppText weight="semibold" style={[type.metaXSmall]}>
          {episodeLabel(episode) || "Unknown episode"}
        </AppText>
        <AppText style={[type.metaXSmall, { color: colors.muted }]}>{parts.join(" · ")}</AppText>
        {payment.comment ? (
          <AppText style={[type.metaXSmall, { color: colors.muted }]}>
            {`“${payment.comment}”`}
          </AppText>
        ) : null}
      </View>
      <TextInput
        value={amount}
        onChangeText={onChangeAmount}
        keyboardType="numeric"
        placeholder="₹"
        placeholderTextColor={colors.faint}
        accessibilityLabel={`Amount to pay ${name} for ${payment.taskType}${
          episode ? ` on ${episode.code}` : ""
        }`}
        style={{
          width: 84,
          minHeight: MIN_TAP_TARGET,
          paddingHorizontal: 10,
          borderRadius: radii.chipLarge,
          borderWidth: 1,
          borderColor: colors.hairlineStrong,
          backgroundColor: colors.surface,
          fontFamily: fontFamily.mono,
          fontSize: 13,
          color: colors.ink,
          textAlign: "right",
        }}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// The member's side: what I have made
// ---------------------------------------------------------------------------

function MemberPayments() {
  const now = useNow();
  const { user, isApproved } = useSession();
  const { data: payments } = usePayments({ uid: user?.uid, enabled: Boolean(user) && isApproved });
  // Payments older than a year, kept as one total per year.
  const { data: archives } = usePaymentArchive({ uid: user?.uid, enabled: Boolean(user) && isApproved });
  const { data: episodes } = useEpisodes(isApproved);

  const byEpisode = useMemo(() => indexBy(episodes, (e) => e.id), [episodes]);
  const allTime = useMemo(() => paidAllTime(payments, archives), [payments, archives]);

  // Year by year: one total each, whether the payments behind it are still
  // listed below or have been folded into it. The newest year is open first.
  const byYear = useMemo(() => yearsPaid(payments, archives), [payments, archives]);
  const [pickedYear, setPickedYear] = useState<number | null>(null);
  const shownYear = byYear.find((y) => y.year === pickedYear) ?? byYear[0] ?? null;

  const paid = useMemo(
    () =>
      payments
        .filter((p) => p.status === "paid")
        .sort((a, b) => (b.paidAt?.getTime() ?? 0) - (a.paidAt?.getTime() ?? 0)),
    [payments]
  );
  const upcoming = useMemo(
    () =>
      payments
        .filter((p) => p.status !== "paid")
        .sort((a, b) => (b.approvedAt?.getTime() ?? 0) - (a.approvedAt?.getTime() ?? 0)),
    [payments]
  );

  const [paidShown, setPaidShown] = useState(PAGE_SIZE);
  const [upcomingShown, setUpcomingShown] = useState(PAGE_SIZE);
  const [explaining, setExplaining] = useState(false);

  const paidPage = pageOf(paid, paidShown);
  const upcomingPage = pageOf(upcoming, upcomingShown);

  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      <MemberHeader title="Payments" subtitle={`${payments.length} entries`} />
      <MemberTabs active="payments" />

      <KeyboardScroll
        contentContainerStyle={{ paddingBottom: 40 }}
        showsVerticalScrollIndicator={false}
      >
      <Bounded style={{ padding: spacing.screen }}>
        {/* The total, clean, with the stamp beside it. Everything else on
            this screen is a row; this is the one thing read at a glance. */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 14, paddingVertical: 4 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText
              style={{
                fontFamily: fontFamily.monoMedium,
                fontSize: 9.5,
                lineHeight: 11,
                letterSpacing: 1.2,
                textTransform: "uppercase",
                color: colors.faint,
              }}
            >
              Total paid to you
            </AppText>
            <AppText
              weight="semibold"
              style={{
                fontFamily: fontFamily.extrabold,
                fontSize: 40,
                lineHeight: 44,
                letterSpacing: -2,
                marginTop: 6,
              }}
            >
              {money(allTime.total)}
            </AppText>
            <AppText
              style={{
                fontFamily: fontFamily.mono,
                fontSize: 10,
                lineHeight: 13,
                color: colors.faint,
                marginTop: 6,
              }}
            >
              {`across ${allTime.count} ${allTime.count === 1 ? "payment" : "payments"}`}
            </AppText>
          </View>
          {/* Only once there is something to stamp. A PAID mark over ₹0 is a
              claim about money that has not moved. */}
          {allTime.count > 0 ? <PaidStamp /> : null}
        </View>

        {/* What was earned in a given year. Payments older than a year are no
            longer listed one by one — they are added up into one total per
            year — so this is where an old year is read. */}
        {shownYear ? (
          <>
            <Ribbon label="Year by year" tone={colors.money} />
            <View style={{ gap: spacing.cardsTight, marginTop: spacing.cardsTight }}>
              {byYear.length > 1 ? (
                <YearFilter
                  years={byYear.map((y) => y.year)}
                  selected={shownYear.year}
                  flavour="money"
                  hideRolling
                  onSelect={(year) => setPickedYear(year)}
                />
              ) : null}
              <Block
                label={`Paid in ${shownYear.year}`}
                value={money(shownYear.total)}
                note={yearNote(shownYear)}
                flavour="money"
                loud={false}
              />
            </View>
          </>
        ) : null}

        <Ribbon label="Paid tasks" tone={colors.money} />

        {paid.length === 0 ? (
          allTime.count > 0 ? (
            <EmptyState
              title="Nothing paid in the last year"
              detail="Older payments are kept as one total per year — pick the year above."
            />
          ) : (
          <EmptyState
            title="Nothing paid yet"
            detail="Once an admin pays for a task you submitted, it appears here."
          />
          )
        ) : null}

        {paidPage.shown.map((payment) => (
          <PaymentRow
            key={payment.id}
            payment={payment}
            episode={byEpisode.get(payment.episodeId)}
            now={now}
          />
        ))}

        {paidPage.hasMore ? (
          <Button
            label={moreLabel(paidPage.hidden)}
            variant="quiet"
            style={{ marginTop: spacing.cardsTight, borderColor: colors.hairlineStrong }}
            onPress={() => setPaidShown((n) => n + PAGE_SIZE)}
          />
        ) : null}

        <Ribbon
          label="Upcoming payments"
          tone={colors.heat}
          action={
            <Pressable
              onPress={() => setExplaining((v) => !v)}
              accessibilityRole="button"
              accessibilityLabel="Why these amounts are estimates"
              accessibilityState={{ expanded: explaining }}
              hitSlop={10}
            >
              <RibbonInfo />
            </Pressable>
          }
        />

        {/* The caveat lives behind the (i) rather than sitting on screen
            permanently — it is important the first time and furniture after. */}
        {explaining ? (
          <View
            style={{
              backgroundColor: colors.bar,
              borderRadius: radii.card,
              padding: 14,
              marginTop: spacing.cardsTight,
            }}
          >
            <AppText
              weight="semibold"
              style={{ fontFamily: fontFamily.bold, fontSize: 12, lineHeight: 15, color: colors.white }}
            >
              Why “estimated”?
            </AppText>
            <AppText
              style={{
                fontFamily: fontFamily.regular,
                fontSize: 11,
                lineHeight: 17,
                color: "rgba(255,255,255,.78)",
                marginTop: 4,
              }}
            >
              {ESTIMATE_DISCLAIMER}
            </AppText>
          </View>
        ) : null}

        {upcoming.length === 0 ? (
          <EmptyState
            title="Nothing waiting"
            detail="Work an admin has approved but not yet paid for appears here."
          />
        ) : null}

        {upcomingPage.shown.map((payment) => (
          <PaymentRow
            key={payment.id}
            payment={payment}
            episode={byEpisode.get(payment.episodeId)}
            now={now}
          />
        ))}

        {upcomingPage.hasMore ? (
          <Button
            label={moreLabel(upcomingPage.hidden)}
            variant="quiet"
            style={{ marginTop: spacing.cardsTight, borderColor: colors.hairlineStrong }}
            onPress={() => setUpcomingShown((n) => n + PAGE_SIZE)}
          />
        ) : null}
      </Bounded>
      </KeyboardScroll>
    </View>
  );
}

/**
 * One entry, on either side of the app.
 *
 * Both the episode and the kind of work are on it: "Voice recording" alone
 * does not tell somebody which of the twelve they did. The working — minutes,
 * rate, and what the admin actually paid against the estimate — is one tap
 * away rather than on screen for every row.
 *
 * `name` is what makes it the admin's version. With it the row leads with the
 * person and folds the kind of work into the line beneath; without it the kind
 * of work leads, because a member already knows who they are.
 */
function PaymentRow({
  payment,
  episode,
  name,
  now,
  canAttach = false,
}: {
  payment: Payment;
  episode?: Episode;
  name?: string;
  now: Date;
  /** An admin can still attach a screenshot to a payment already marked paid. */
  canAttach?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const detail = breakdownOf(payment);

  // Admin: "Voice recording · EP-61 · রক্তমুখী নীলা". Member: the episode alone,
  // since the kind of work is the headline above it.
  const context =
    [name ? payment.taskType : null, episode?.code, episode?.title].filter(Boolean).join(" · ") ||
    "No episode";

  return (
    <Card radius={11} style={{ paddingVertical: 11, paddingHorizontal: 12 }}>
      {/* The download sits beside the row rather than inside it: tapping the row
          opens the working, and tapping the icon saves a file. Two actions on
          one line, so they are two controls. */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.chips }}>
        <Pressable
          onPress={() => setOpen((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityLabel={`${name ? `${name}, ` : ""}${payment.taskType}, ${detail.total}. ${open ? "Hide" : "Show"} how it was worked out`}
          android_ripple={{ color: colors.ripple }}
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: spacing.chips }}
        >
          {name ? <Avatar name={name} size={26} variant="light" /> : null}
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText weight="semibold" style={[type.bodySmall]}>
              {name ?? payment.taskType}
            </AppText>
            {/* Bengali title: AppText gives it Noto Sans Bengali. */}
            <AppText
              numberOfLines={1}
              style={{
                fontFamily: fontFamily.regular,
                fontSize: 11.5,
                lineHeight: 16,
                color: colors.muted,
                marginTop: 2,
              }}
            >
              {context}
            </AppText>
            <AppText
              style={{
                fontFamily: fontFamily.mono,
                fontSize: 10,
                lineHeight: 13,
                color: payment.status === "paid" ? colors.money : colors.faint,
                marginTop: 3,
              }}
            >
              {payment.status !== "paid"
                ? "Waiting to be paid"
                : payment.settledFromAdvance
                  ? name
                    ? "Paid from their advance"
                    : "Paid from your advance"
                  : "Paid"}
            </AppText>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <AppText weight="semibold" style={[type.bodySmall]}>
              {detail.total}
            </AppText>
            <AppText style={[type.metaXSmall, { color: colors.faint, marginTop: 2 }]}>
              {payment.status !== "paid" ? "estimate" : open ? "hide" : "how?"}
            </AppText>
          </View>
        </Pressable>
        <ProofDownload payment={payment} now={now} />
      </View>

      {open ? (
        <View
          style={{
            marginTop: 11,
            paddingTop: 11,
            borderTopWidth: 1,
            borderTopColor: colors.hairline,
            gap: 7,
          }}
        >
          {detail.working ? (
            <>
              <BreakdownLine label="Rate" value={detail.rate ?? "—"} />
              <BreakdownLine label="Work" value={detail.quantity ?? "—"} />
              <BreakdownLine label={detail.working} value={detail.total} emphasis />
            </>
          ) : (
            <BreakdownLine label="Amount" value={detail.total} emphasis />
          )}

          {detail.note ? (
            <AppText style={[type.metaXSmall, { color: colors.faint, lineHeight: 15 }]}>
              {detail.note}
            </AppText>
          ) : null}

          {/* How long the screenshot has left, or that it has gone. The icon
              above is only drawn while there is something to download, so this
              is the line that accounts for the one that vanished. */}
          <ProofNote payment={payment} now={now} />

          {canAttach ? <ProofAttach payments={[payment]} now={now} compact /> : null}

          {/* What the admin said when they approved it. Worth surfacing:
              it is the only feedback most work ever gets. */}
          {payment.comment ? (
            <View
              style={{
                marginTop: 4,
                backgroundColor: colors.surfaceSunken,
                borderRadius: radii.chipLarge,
                paddingVertical: 9,
                paddingHorizontal: 10,
              }}
            >
              <AppText style={[type.metaXSmall, { color: colors.faint }]}>
                {name ? "Note left on approval" : "Note from the admin"}
              </AppText>
              <AppText style={[type.bodySmall, { color: colors.muted, marginTop: 3 }]}>
                {`“${payment.comment}”`}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

function BreakdownLine({
  label,
  value,
  emphasis = false,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "baseline", gap: spacing.chips }}>
      <AppText
        style={{
          flex: 1,
          minWidth: 0,
          fontFamily: emphasis ? fontFamily.monoMedium : fontFamily.mono,
          fontSize: 10.5,
          lineHeight: 14,
          color: emphasis ? colors.ink : colors.muted,
        }}
      >
        {label}
      </AppText>
      <AppText
        weight={emphasis ? "semibold" : "regular"}
        style={{
          fontFamily: emphasis ? fontFamily.semibold : fontFamily.mono,
          fontSize: emphasis ? 13 : 11,
          lineHeight: 15,
          color: emphasis ? colors.money : colors.ink,
        }}
      >
        {value}
      </AppText>
    </View>
  );
}
