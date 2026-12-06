# Project status

Last updated: **5 October 2026** (why those two screens could not read anything)

A running record of where this stands and what is left. Written to be read
cold, after a gap, by someone who has forgotten the details.

---

## One-line summary

The backend is live and the app **runs on a phone**: signed in, assigning
work, reminders reaching the device. The first-run list was worked on 20–21
September and turned up four real bugs, all fixed and merged. The work since
is features, not commissioning.

---

## What is done

All ten steps of the handoff's build order, plus CI/CD.

| Step | State |
| --- | --- |
| 1. Firebase, Google sign-in, owner claim, rules | done, deployed |
| 2. Expo scaffold, package, icons, splash | done |
| 3. Board, Episodes, episode detail, Team, person detail | done |
| 4. Requests and the approval flow | done |
| 5. Assign flow | done |
| 6. Notify screen, owner-only gating | done |
| 7. Member app, both states | done |
| 8. Escalation engine, FCM, Telegram bot | done, deployed |
| 9. WhatsApp and SMS adapters | done, **shipped switched off** |
| 10. Build and Play listing materials | materials written; **no build shipped** |
| CI / deploy workflows | done, green |

**Tests: 274 backend, 319 app.** All green. `npm test` at the root runs the
backend suites (unit + rules + six emulator suites); `npm run verify` in
`mobile/` runs typecheck, unit tests and a render of all 17 routes.

**Local gotcha:** `functions/.env` shadows the `OWNER_EMAILS` the test scripts
set, so the auth suite fails on a machine that has one. `functions/.env.kahiniscope-demo`
(gitignored, project-scoped, holds `owner@kahiniscope.test`) fixes it. CI never
hit this because `functions/.env` is not in the repo.

## Live infrastructure

- **Firebase project id: `kahiniscope-5c9ee`** (display name "Kahiniscope").
  There is also an empty `kahiniscope-production` project in the same account —
  a trap. Nothing uses it. Worth deleting once its service account is no
  longer referenced anywhere.
- **Firestore: `asia-south2` (Delhi).** Fixed at creation, cannot move.
- **Regions differ on purpose** — three constants in `functions/src/config.ts`:
  `REGION` = asia-south2 (Firestore triggers must sit with the database),
  `BLOCKING_REGION` = asia-south2, `SCHEDULER_REGION` = **asia-south1**
  because Cloud Scheduler does not exist in asia-south2.
- **13 functions deployed**, rules and indexes released. The contacts work
  adds five more, and the payments work adds `attachPaymentProof` and
  `purgeExpiredProofs` — none of them deployed yet.
- **Scheduled jobs, none yet observed running:** `escalateDaily` at 09:00
  Asia/Dhaka, `purgeOldData` Sundays at 03:00, and `purgeExpiredProofs` daily at
  03:30 — the last one is the only mechanism deleting payment screenshots, so it
  is the one to check first after deploying.
- **GitHub: `krdevil74/Kahiniscope`, public.** Push to `main` → CI → deploy,
  automatically.

## Local files that are NOT in the repo

Gitignored, and they must exist for anything to work locally. If the machine
is wiped, these are what has to be recreated:

| File | Contains |
| --- | --- |
| `functions/.env` | `OWNER_EMAILS` (two addresses), `TELEGRAM_BOT_USERNAME` |
| `mobile/.env` | the `EXPO_PUBLIC_*` Firebase web config + Google web client id |
| `mobile/google-services.json` | from the Firebase console, Android app |
| `functions/.env.kahiniscope-demo` | `OWNER_EMAILS=owner@kahiniscope.test`, so `npm test` passes locally |

`mobile/.env.example` and `functions/.env.example` document every key. The
deployed backend does not depend on the local copies — GitHub secrets
(`OWNER_EMAILS`, `FIREBASE_SERVICE_ACCOUNT`) drive the deploy.

## What the first run turned up

Four bugs that could only appear on a device, all fixed in PR #1
(`9562f60`, merged, deployed):

1. **Sign-in never left its own screen.** The gate lives in `app/index.tsx`
   and only runs at `/`. Signing in updated the session and moved nothing, so
   the credential landed and the person sat looking at the button they had
   pressed. `app/pending.tsx` had the same bug: an approval arriving while the
   holding screen was open could not move them either.
2. **`expo-notifications` resolves a shim on web** rather than being absent,
   and its methods throw when called — so the module-present check was not
   enough and `getLastNotificationResponseAsync` took the web render down.
3. **A bundle built without the `EXPO_PUBLIC_*` variables** got an empty
   Firebase config and died at module load: an instant crash back to the
   launcher with nothing to read. `firebase.ts` now names the missing keys.
4. **No `google-services.json` in the APK.** It is gitignored, EAS builds from
   a git archive, and no EAS secret was set — so the native Firebase app never
   initialised and FCM could not issue a token.

### What EAS needs, and now has

Both remote-build failures were the same shape: a gitignored file is not on
the build server. Set on the EAS project (all three environments):

- `GOOGLE_SERVICES_JSON` — file type, secret
- the seven `EXPO_PUBLIC_*` values — string, plaintext (they are public
  identifiers; the boundary is the rules and the claims)

Do **not** put `EXPO_PUBLIC_EMULATOR_OWNER` there: `docs/10` records the owner
address leaking into the bundle through it once already.

The GitHub Actions build path (`android-build.yml`) wants the same values as
repo secrets and still has none — `EXPO_TOKEN` and `GOOGLE_SERVICES_JSON` are
both unset, so that workflow has never run. CLI builds are the working path.

### First-run test list — worked, 21 Sep

Sign-in, the board, adding an episode with a Bengali title, assigning, and
**Nudge now** all confirmed on a real phone. Still unproven on a device: a
second account registering and being approved, and push actually arriving
(the rebuild carrying `google-services.json` is `088d4596`).

Known failure modes: `DEVELOPER_ERROR` at sign-in means the SHA-1 does not
match (verified correct as of 16 Sep — cert `c616e477…706b`); silent push
means `fcmTokens` is empty.

## Since the first run: what was added

Asked for on 21 September, built on `feat/contacts-crafts-and-messaging-docs`:

- **A person has several crafts, not one.** `craft: string` became
  `crafts: string[]`, capped at five, editable by the person at registration
  and by an admin on the person page. Old records read as a list of one, so
  there is no migration to run.
- **The "Assign to" row scales.** Search by name or craft, and the chips
  collapse behind "+ n more" past six people — the selected person is never
  among the ones hidden.
- **People with no app.** An admin adds somebody against a phone number from
  **Team → Add someone without the app**. They are assignable immediately and
  the board counts them. Marked `accountless: true`, with no Firebase Auth
  user behind them; the phone number is the identity, normalised on the server
  and unique across every user record. Push is not on their chain — there is
  no device — so the admin picks WhatsApp, Telegram or SMS.
- **Telegram for somebody with no app.** Only they can create a chat id, so
  the person page mints an invite link and hands it to the share sheet. The
  same single-use token and the same webhook as the app's own Connect
  Telegram.
- **Merging a contact into a real account.** When they finally install the
  app and register with the same number, the approval queue says so — naming
  the contact and its open tasks — and offers **Approve & link**, which moves
  the tasks, carries the crafts and the channel over, deletes the contact and
  approves the account in one commit. Deliberately an admin decision: a number
  typed into a form is a claim, not a proof.
- **`docs/12-messaging-integration.md`** — WhatsApp and Telegram end to end,
  including the contact flow and the troubleshooting tables.

Five new callables, all admin-gated: `addContact`, `updateContact`,
`removeContact`, `contactTelegramLink`, `approveAndLinkContact`.

## Submitting, reviewing and payments

Asked for on 21 September, built on `feat/payments`. Full detail in
`docs/13-payments.md`.

- **Work is handed in, not closed.** `Mark done` became `Submit for review`.
  A task is `open`, `submitted`, `approved` or `paid`, and only an admin moves
  it past submitted. Reminders stop the moment work is submitted — the member
  is no longer the one who is late.
- **Rejection is not a state.** Sending work back puts the task at `open` with
  `rejectedAt` and a required reason, which is what the escalation engine
  reads to chase it **every other day** instead of climbing the ladder.
- **Rates are per person.** Voice carries two (character and narration,
  different figures for the same artist), sound design per minute, cover
  design per cover. Everything else is a figure the admin types. A blank is
  not zero — it means "no rate for this".
- **Approving opens a payment** with the rate snapshotted, so raising
  somebody's rate later cannot restate what past work was worth. The member
  sees an estimate under a disclaimer; the admin sets the real figure when
  paying, and it is allowed to differ.
- **A Payments tab for both sides.** The admin gets a queue with the working
  shown and an amount field pre-filled with the estimate. The member gets paid
  all-time and pending-estimate, kept strictly apart.

`done` still exists, written alongside the status and meaning what it always
meant — accepted — so every percentage and the escalation query keep working.
A task written before any of this reads as `approved`, and no migration runs.

- **Advances.** An artist can be paid before the work exists. The money sits
  on their record as a balance; approving their work spends it, all or
  nothing, and the payment is created already paid with no queue entry. A
  balance that does not cover the work is left alone. The balance is
  server-owned — beyond an admin's reach as well as a member's — and both
  paths that move it are transactions, because it is exactly the field two
  admins could race on.
- **Notifications on every admin action.** Approved, sent back, paid,
  advanced. They ride the reminder chain, and a failed send never rolls back
  the thing that caused it.

Three new callables: `reviewTask`, `markPaymentPaid`, `addAdvance`. Two new
collections, `payments` and `advances`, that no client may write.

## The bug the payments work left behind

Found on 30 September: **an admin's own task closed without opening a payment.**
The box on the episode screen still wrote `done` straight onto the task, the way
it did when `done` was the whole model. Nothing else on an admin's side closes a
task — `/my-tasks` redirects them to the board, so they have no **Submit for
review** button — so their own work went in, counted as complete everywhere, and
was never owed to anybody. It could not be rescued after the fact either: the
member-submit rule requires `done == false` and `reviewTask` only accepted
`submitted`, so the task was a dead end.

The box is now a decision, not a write: the admin's own task is **approved on
the spot and opens a payment**, anybody else's goes to the review queue where
the form that prices it lives, and a task already in is locked because there is
no un-opening a payment. `reviewTask` allows exactly one exception to "approve
follows submit" — your own work — guarded on `done` so a task closed by an older
build can never be paid for twice. The three note lines that promised
"reminder #1 in 3d" on work that is in review say "in review" instead.

Detail and the state table: `docs/13-payments.md`.

## The bug the perf work left behind

Reported on 4 October: **the admin's Payments tab said "No payments yet"** under
every chip, with a fortnight of payments sitting in the database.

Nothing was wrong with the data or the backend — checked, in production: paid
payments exist with `paidAt` timestamps (the `markPaymentPaid` logs show six on
1–2 October), the composite index on `payments` is deployed exactly as
`firestore.indexes.json` declares it, and the rules let an admin read and
aggregate the collection. What was wrong was the shape of the asking. Twelve
bars were twelve aggregation queries opened at once and gathered with
`Promise.all`, so **one rejection among the twelve discarded all twelve** — and
the screen had no way to say the difference between "nothing was paid" and "I
could not ask". It chose the first, in those words, about somebody's own money.

Three changes, in `mobile/src/lib/data.ts` and the screen above it:

- the months are asked **four at a time and each retried once**, rather than
  twelve at once with no second attempt;
- behind them, **one capped read of the window** (500 payments, newest first)
  bucketed by month on the phone — the figures stay right and the cost stays
  bounded, and the screen says where they came from;
- if even that fails, the **error is said out loud with Try again**. "No
  payments yet" now appears only when the screen actually knows it, and a month
  that would not load says so instead of reading as a month nobody was paid in.

If the note *"Added up on this phone, because Firestore would not total these
months"* shows up on a device, the aggregations themselves are failing there and
that is the next thing to look at — the chart works either way now, which is
the point.

Detail: `docs/13-payments.md`, "When the bars will not add up".

## The same bug, on the Episodes screen

Reported the same day: **the Broadcast half listed nothing**, under last month
and under the year alike, while In progress listed fine.

Checked in production first. The **Backfill broadcast dates** workflow was
re-run and reported `Read 2 broadcast episodes. Dated 0 from the air date, left
2 that already had one.` So: two episodes are marked broadcast, both already
carry a `broadcastAt`, and nothing needed dating. **No data was missing** — and
if more episodes are expected in that half, they have not had their status
switched; the Broadcast half means *marked broadcast*, not *already aired*.

What was broken was the screen:

- **Picking a year cleared the chosen month**, and the month is what the half
  actually queries. That left an empty list headed "Nothing that month" about a
  month nobody had picked — which is exactly what a filter that has lost your
  episodes looks like. A year now lands on the newest month of that year.
- **The four counts were a `Promise.all`**, so one refusal zeroed all of them:
  both tiles read 0 and the undated-episode note went quiet, because the gap it
  reports was 0 − 0. Gathered with `allSettled` and retried now, and a count
  that did not answer is a **—** rather than a zero.
- **A month that would not load read as a month nothing went out in.** Retried,
  and it says so now.
- **A fourth count** — every episode, whatever its status — against the two
  halves. An episode stored with a status neither half names is in neither
  query and appears nowhere, where before the split it folded into "in
  progress" and was at least visible. The screen now says how many and how to
  put them back.

Detail: `docs/03-admin-screens.md`.

## The chips that belonged to another product

Asked for on 4 October, after the two fixes above: the Episodes and Payments
filter chips did not look like the rest of the app.

They were right. Those two rows, and the pair of slate tiles above them, were
the last controls still drawn in the monochrome they were prototyped in —
black-filled pills with grey labels, a white tile and a near-black one — while
every other block in the app is one of the five brand colours used as a flat
fill. The chips also set their own font sizes by hand instead of taking the
type scale, which is the other half of why they read as foreign.

**A flavour** is the fix: `FLAVOURS` in `theme/palettes.ts` groups each colour
into the four shades a block needs — `soft`, `text`, `fill`, `onFill` — which
is the device the dashboard tiles are already built from. A chip or a tile asks
for `money`, `info` or `attention` by name and cannot end up with an
unreadable pairing, because the pairing is decided once, with the contrast
measured.

Where each one goes is the palette's existing law, not decoration: **mint on
Payments** because that panel is money, **blue on Episodes** because the slate
is information and because mint is what is done (so the Broadcast tile is
mint), **pink for the notes** under both filters because pink is what wants
attention. Those notes also moved out of 9.5px grey into a tinted block — a
sentence that says "4 of 11 broadcast episodes will not appear in any month"
is not a footnote.

Three shades were added to make the pairings honest: `infoDeep`, because blue
is the one tone that fails on its own tint (3.2:1, against money's 4.4 and
attention's 4.6), and `onInfoFill` / `onAttentionFill` beside the `onMoneyFill`
that was already there. White is never text on a raw fill — 1.4:1 on mint, 2.2
on blue, 3.0 on pink — which is why each fill carries its own darkened hue
instead.

**Not changed:** the dashboard itself, which is the reference. Its blue tile
still uses `info` rather than the new `infoDeep`, so its label sits at 3.2:1 —
worth raising one day, but not while it is the thing everything else is being
matched to.

## The admin's money, in the member's language

The step named at the end of the chip work, asked for straight after it: the
admin's Payments panels, flavoured the way the member's Summary is.

Both panels answered a question about money in a white card with a near-black
number, while the member's Summary — the same money from the other end — was
built from the palette. They are the same two devices now, through one shared
`Block`: the soft tinted tile, and the raw fill for the one figure that earns
it.

**Exactly one block is loud at a time**, and which one follows the admin's
actual job. Somebody owed → the queue is a pink hero and what has gone out
stands down to soft mint. Nobody owed → the queue goes quiet mint and the paid
total takes the raw mint, which is the member's "earned, all time" block seen
from the other side of the payment. That restraint is the thing that makes the
Summary land; a screen where everything shouts says nothing.

The pending figure stays the count of people waiting rather than the amount:
the amount is an estimate until an admin agrees it, and an estimate does not
get the hero. The paid figure goes quiet and says "could not be added up" when
it could not be — the honesty work from earlier in the day, kept.

**One thing was tried and dropped:** holding captions back with opacity on a
loud block, the way the member's earnings block does by hand at .85. Fine on
mint at 6.8:1, and it falls apart elsewhere — .80 puts a caption at 4.0 on
blue and 3.7 on pink, and on the pending block that caption is the line
telling an admin what to do. Captions are full strength; 9.5px uppercase
monospace beside a 40px figure is already told apart.

**Not changed:** the member's own Payments total. It is deliberately bare —
"the total, clean, with the stamp beside it" — and the PAID stamp is drawn in
`money` at 2.5px, which on raw mint would lose the one mark of colour that
block exists for.

## The answer: one field, not two

Screenshots from the phone on 5 October, and this time the screens said what
was wrong rather than shrugging — "That month would not load", "Could not be
added up". The honesty work from the day before is what made this findable.

The split in what worked was exact:

| Worked | Failed |
| --- | --- |
| the pending queue (`status == pending`) | the month totals (`status == paid` **+ a `paidAt` range**) |
| both episode tiles (`status in [...]`) | the capped read behind them, same two fields |
| the tasks behind each card (`episodeId in [...]`) | the paid month list, same two fields |
| the in-progress slate (`status in [...]`) | the broadcast month list (`status in [...]` **+ a `broadcastAt` range**) |

**Every query that wanted a composite index failed. Every query that did not,
worked.** The indexes are declared in `firestore.indexes.json`, deployed, and
listed by `firebase firestore:indexes` exactly as declared — and they are not
serving these queries. Worth a look in the console at their *state*, which the
CLI does not print.

The fix does not wait on that, because the second field was never needed.
`paidAt` is written in the same breath as `status: "paid"` and is null
otherwise; `broadcastAt` is stamped when an episode goes out and cleared when
one is reopened. **A date on those fields already means the status.** So every
one of those queries now asks for a range on the date alone — one field, the
single-field index every field gets for free — and the status is checked in
memory on the documents that come back, which costs nothing and keeps a
hand-edited record out.

**No query the app makes needs a composite index any more.** The declared ones
are left in place rather than deleted: an index in a bad state is worth
looking at, not worth quietly removing the evidence of. The Cloud Functions
still use theirs (escalation), and those have not been observed running yet.

Three more things from the same screenshots:

- **A broadcast card showed the air date.** An episode due on the 20th of
  August and marked broadcast on the 3rd of September went out in September,
  which is where the month filter above the card had already put it; the card
  said `Air 20 Aug` beside it. It says `Out 03 Sep` now, falling back to the
  air date for the episodes marked before the app recorded when.
- **The ⤓ on a payment opened the share sheet**, which offered WhatsApp and
  Messenger to somebody who only wanted to keep their own evidence. It saves
  to the phone's photos now, asking once, write-only — and falls back to the
  share sheet if that is refused or the module is not in the build.
  `expo-media-library` is a new native dependency: **this needs a new build,
  not an OTA update.**

## Asked for on 30 September, in the same branch

- **Three more task types, and a box.** `Narration`, `Introduction` and
  `Special task` join the original nine, and under the grid a dashed **Something
  else** chip opens a text box — because the alternative is shipping a build
  every time a new kind of work appears. `Task.type` was always a plain string,
  so a typed-in type is a task like any other; it is normalised to one line and
  40 characters. `Narration` is priced off the per-minute narration rate an
  artist already carries, so approving it asks no unit question. Everything else
  new is a figure the admin types.
- **The admin's paid list reads like the member's.** It is now the same row —
  name and avatar added — so the episode, the minutes, the rate and what was
  actually paid against the estimate are one tap away instead of being
  reconstructed from a name and a task type. Paged rather than cut off at twenty.
- **A screenshot proves the payment.** The admin attaches the confirmation image
  where they type the figure; the artist gets a ⤓ that saves it through the share
  sheet. The bytes live in `paymentProofs/{paymentId}`, **not** on the payment,
  and are deleted after 30 days by `purgeExpiredProofs` (daily, 03:30 Dhaka) —
  every total in the app loads payment documents, and nobody should pay to fetch
  a JPEG to add up a column. The payment keeps two dates so no screen has to load
  an image to know whether to offer the download.

**The Episodes screen was rebuilt on 3 October so it stops getting slower.** It
loaded every episode and every task to draw two numbers; it is now two tiles over
bounded queries — **In progress** opens the slate live, **Broadcast** asks for one
month at a time, and the counts are aggregations. Broadcast episodes filter on a
new `broadcastAt`, stamped by the status switch, because an episode due in August
and marked broadcast in September went out in September. **Run the Backfill
broadcast dates workflow after deploying**: every episode marked broadcast before
this has no such date and is invisible under every month until it does. The
screen says how many those are rather than hiding them. Needs the new composite
index on `episodes` (`status`, `broadcastAt`).

**Deleting work, 3 October.** A mistyped episode or a task on the wrong person
could only be undone from the Firebase console. Now: a × on each task row in
episode detail, and a delete at the foot of the episode screen that takes the
episode, its tasks, its script link and its roster together — Firestore does not
cascade, so that has to be a function. Both refuse anything that has been
accepted, because a payment record names the task and deleting it would leave
money owed for a job not in the database; the answer for finished work is to mark
the episode broadcast. `firestore.rules` now refuses the direct delete of a task
for everybody, admins included — the guard only means something if that door is
shut. Two new callables: `deleteTask`, `deleteEpisode`, and a new emulator suite
(`npm run test:removal`).

**The admin's Payments tab was rebuilt on 30 September so it stops getting
slower.** It used to subscribe to the whole `payments` collection and add it up
on the phone — the cost of opening it grew with every payment the operation had
ever made. It is now two panels over three bounded queries: a **Payment pending**
count that unfolds the queue when tapped, and a **twelve-bar month chart** whose
bars are Firestore aggregation queries (a sum and a count, no documents), with a
year filter and a tap that loads one month's payments on demand. Needs the new
composite index on `payments` (`status`, `paidAt`) — deploy the indexes with the
functions.

**Bug found on the device, 30 September:** every payment row on a member's
screen read "No episode". A task's `episodeId` is a DocumentReference and
`reviewTask` copied it onto the payment whole, but both sides look an episode
up by id. The server now writes the id, and the payment converter reads either
shape — so the payments already written keep working, no migration. It was the
one converter in the app that did not go through `toId`.

Two new callables and one new scheduled job: `attachPaymentProof`,
`purgeExpiredProofs`. One new collection, `paymentProofs`, that no client may
write. **A new Android build is required** — four native modules were added
(`expo-image-picker`, `expo-image-manipulator`, `expo-file-system`,
`expo-sharing`), two of them with config plugins, so the existing dev client
cannot pick or save an image until it is rebuilt.

---

## The single-palette UI, the episode life cycle and the script link

One branch, `feat/blocks-ui`, open as PR #11.

**One interface, one palette.** The dark/light theme pair is gone —
`ThemePicker`, `theme/theme.tsx` and `theme/preference.ts` deleted. Every
colour comes from one `PALETTE` built on the five brand colours, used as
large flat fills on white with a near-black bar across the top. The bar is a
true neutral so it no longer collides with the violet tab strip below it.

**The member side is three tabs**: Summary (new, and the landing page),
Tasks, Payments. Payments opens on the total with a diagonal PAID stamp, then
a ribbon per section.

**The admin side matches it**: the board opens on the same three soft-fill
tiles the member summary does, the slate block is a violet fill rather than a
second near-black one, the "+" is violet because the yellow belongs to the
mark, and Back is the same pill as Sign out.

**Episodes have a life cycle**: `in_progress` and `broadcast`. Marking an
episode broadcast takes it off the new-task screen and nothing else — its
tasks, percentages and payments stay. `lib/episode-status.ts` reads
"production" and "released" too, which are the two spellings already in the
live database; only the new pair is ever written, so the old ones age out.

**Episodes carry a script link**, one Google Drive URL, readable only by the
people with a task on that episode. It is **not** a field on the episode
document — that document is listed by every approved account so the member
screens can put a code against a task. It lives at
`episodes/{id}/private/script`, and the rules gate it on a roster at
`episodes/{id}/private/roster` that `syncEpisodeRosterOnTaskWrite` maintains.
Rules cannot ask "does this person have a task here" directly: task ids are
generated, so there is no path a rule could construct. The roster is
admin-read-only, so the check does not publish who is working on what.

One new trigger, `syncEpisodeRosterOnTaskWrite`. **It has to be deployed
with the rules** — the rules read a document only the trigger writes, so
rules without the trigger means no member can open any script.

---

## TBD

### Blocking a real launch

- [x] **Run the app on a phone.** Done 20–21 Sep.
- [x] **Deploy the contacts work.** Merged and deployed 21 Sep.
- [x] **Deployed the episode life cycle and the script link**, 23 Sep, run
      `35882939729` off `82cb44b`. Rules and indexes released,
      `syncEpisodeRosterOnTaskWrite` **created** in `asia-south2`, 22
      functions live. The two had to go out together: the script rule reads
      `episodes/{id}/private/roster`, which only the trigger writes.
- [x] **Deployed the payments work**, 23 Sep, same run. `reviewTask`,
      `markPaymentPaid` and `addAdvance` are live and the rules that go with
      them are released. **The APK has to be rebuilt and shipped** — the
      member write on `tasks` moved from `done` to `status`, so a build older
      than this cannot submit work against the rules now in production.
- [x] **Backfilled the episode rosters**, 23 Sep, run `35884033205`:
      *Read 9 tasks. Wrote 2 rosters.* The script link now works on episodes
      that existed before the deploy. The workflow stays for a re-run if the
      trigger is ever rolled forward again; it is idempotent.
- [x] **Collection clean-up workflow**, 29 Sep. *Purge a collection* in the
      Actions tab: pick a collection from a dropdown, a date, and everything
      dated before it goes. Counts first — `dry-run` is the default and
      deletes nothing. Answers the request the weekly one-year sweep cannot,
      without anybody editing the retention window to get at one collection.
      `users` and `settings` are deliberately not on the dropdown.
      **Never run against production yet.**
- [ ] **Confirm push on the device** with build `088d4596` — `fcmTokens`
      non-empty, then **Nudge now** buzzes.
- [x] **Telegram bot — live, 21 Sep.** `@Kahiniscope_bot`. Both secrets hold
      real values in Secret Manager, the bot name is set in `functions/.env`
      and as the repository **variable** `TELEGRAM_BOT_USERNAME`, the
      functions were redeployed to bind the secret versions, and `setWebhook`
      returned `ok:true`. Verified end to end: `/start` to the bot answers
      with the connect prompt, which proves the token, the webhook, the
      secret header and the outbound send all work. Still unproven on a
      phone: an invite link actually writing a `telegramChatId`, and a
      reminder arriving in Telegram with its **Mark done** button.
- [ ] **Watch the first real `escalateDaily` run** at 09:00 Dhaka. It has
      never fired against real data.
- [ ] **Play Console**: developer account, identity verification (days), then
      the 14-day / 12-tester closed test if the account is newer than
      13 Nov 2023. Recruit 15. This is the long pole — start before the build
      is ready, not after. **The ordered checklist is
      `docs/14-play-store-runbook.md`.** As of 24 Sep the account has not been
      opened, which makes it the critical path for everything else.
- [ ] **Screenshots** for the listing: `npm run screenshots` captures the
      phone ones from a real device over adb. Now possible — the preview APK
      has been installed and run on a phone since 20 Sep. The three taken on
      28 Sep are in `design/actual-ui-v1/`. Play wants 7-inch and 10-inch
      tablet shots too, and there is no tablet: `npm run screenshots:tablet`
      captures those off the web target at tablet dp sizes, and the eighteen
      it produced are in `design/store-screenshots/`.
- [ ] **Privacy policy needs a public URL** and a **support contact address**.
      The hosting is built: `site/build.mjs` generates the page from
      `mobile/store/privacy-policy.md` and `.github/workflows/pages.yml`
      publishes it to GitHub Pages. Two things outside the repository are
      still needed — create the address, and set it as the repository
      variable `SUPPORT_EMAIL` with Pages sourced from GitHub Actions. The
      build refuses to publish a page carrying the placeholder.

### Worth doing, not blocking

- [ ] **`firebase-functions` 6.6.0 → 7.3.2.** A major version with breaking
      changes; deliberately deferred while the first deploy was being fought
      through. The CLI nags on every deploy.
- [ ] **Delete the empty `kahiniscope-production` GCP project** once nothing
      references its service account.
- [ ] **Back up the EAS keystore** (`eas credentials` → download). Losing it
      means never being able to update the app under this package name.
- [ ] **Workload Identity Federation** instead of the long-lived
      `FIREBASE_SERVICE_ACCOUNT` JSON key, if more than one person ever pushes.
- [ ] WhatsApp and SMS remain off. `docs/09` has the switch-on path and the
      real costs. Both were built so this is configuration, not code.

### Deliberately not doing

- **WhatsApp by default.** It bills per message; the design's "1,000 free
  conversations" is Meta's old model. Push and Telegram cover everyone for
  nothing.
- **SMS by default.** Textbelt's free key is one message a day for the whole
  key, not per person.
- **Auto Android builds on push.** EAS free tier is a handful of builds a
  month; the build workflow is `workflow_dispatch` only.

---

## Decisions worth not relitigating

- **Claims are the security boundary**, not the UI. Rules read
  `request.auth.token.role` / `.status`, minted by Cloud Functions.
- **Percentages are never stored**, always counted from the snapshot on screen.
- **The escalation ladder is read from `settings/global`**, never hard-coded,
  by both the app and the scheduled job. They are separate implementations and
  must agree — both are unit tested against the same examples.
- **The channel order is push → Telegram → WhatsApp → SMS**, taken from the
  handoff's escalation-engine section. The Notify screen's copy said
  WhatsApp first; that contradiction was resolved in favour of the engine, and
  the status tags on that screen are now derived from the real order rather
  than being fixed strings.
- **The owner address is not in the repo.** `OWNER_EMAILS` comes from the
  environment. Git history was rewritten on 15 Sep to remove it, along with
  the author email, which is now a GitHub noreply address.
- **Retention is one year** for episodes, tasks and reminderLog, with a
  90-day floor whatever the settings say. The privacy policy states this, so
  changing one means changing the other.
- **Payments are never deleted, only folded** (6 December 2026). The same
  weekly sweep adds each *paid* payment older than the window to
  `paymentArchive/{uid}_{year}` — one total per person per Dhaka calendar year,
  with a month-by-month split — and removes it in the same transaction.
  Pending payments are never touched. `payments`, `advances` and
  `paymentArchive` are off the manual purge list. The privacy policy and the
  account-deletion page were rewritten to say so. `fresh-start` still empties
  everything but `users` and `settings`, archive included — it is a wipe of
  test data, not a retention tool.
- **`asia-south1` would have been the better home for the database.** Same
  distance from Dhaka, full service coverage, one region instead of two. Not
  worth moving now — a Firestore location cannot be changed.

## Where the detail lives

`docs/01` through `docs/11`, one per build-order step plus CI. Each records
what was built, what was verified, and what was deliberately left out.
