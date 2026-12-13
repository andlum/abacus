# Notifications: each person chooses what they hear about

## Status

**Open, 2026-12-13.** Six questions wait for the owner. Nothing is built.

Already decided, by the owner, while the Inbox was specced
(`docs/specs/2026-12-13-inbox.md`):

- **Notifications are not the Inbox.** The Inbox holds only things someone
  has to act on. A notification only says that something happened. The two
  share no table, no code and no button.
- **Each person chooses for themselves, in Settings.** "Controlled for each
  individual in settings."
- **Off until a person turns it on.** A new charge is announced only to
  "people who turned it on". Nobody gets mail they did not ask for.
- **A recurring cost on the default split is a new charge like any other.**
  It needs nobody's attention, so its only signal is the new-expense
  notification, for the people who chose it.

One hard rule, not open to a question:

- **Never anything about an income.** Incomes are private. No `income.*`
  entry is ever a notification, for anyone, and a test enforces it.

Boards: `docs/design/2026-12-13-notifications.html`.

## The ask

> "Inbox is specifically for Actionable items (e.g. recurring charge needs an
> amount), not just notifications for new charges getting added."
>
> "If we have a default split for a recurring cost, it shouldn't need a
> human's attention. We should just push a notification about the new charge
> if it's enabled in settings."
>
> Notifications of new charges should be pushed to people, "controlled for
> each individual in settings".

## Today

Nothing tells anyone that something changed. To know that Sam added a
charge, Alex opens the app and reads Activity or the Ledger.

What exists that this builds on:

| Piece | Where | What it gives us |
| --- | --- | --- |
| The audit log | `src/lib/audit.ts`, table `audit_log` | Every change writes one entry in the same transaction (`writeAudit`). `AUDIT_ACTIONS` is the closed list of 81 actions. |
| Activity | `src/lib/activity.ts` | `describe()` turns an entry into a sentence ("Sam's agent added Groceries"). `PRIVATE_TO_ACTOR` and `OWNER_ONLY` say which entries other people must not see. |
| Mail | `src/lib/mail.ts` | `createMailer()` sends through `SMTP_URL`. In production, without it, `createMailer()` throws, and sign-in links could not be sent. So every working production server can already send mail. |
| The site address | `src/lib/site.ts` | `BETTER_AUTH_URL`, already used for links in invitation mail. |
| The daily job | `src/lib/daily-job.ts`, started in `src/instrumentation.ts` | A timer inside the server (first run after 10 s, then hourly). |
| The phone | `apps/ios` | Signs in with a server address and a token. It has no push code, no push entitlement and no notification permission. |

What the audit entries already say, for the events on offer:

| Event | Audit entry | How to tell it apart |
| --- | --- | --- |
| A new expense, by a person | `expense.posted` (or `expense.unassigned`) | `detail.source` is `manual`, no `detail.supersedesId` |
| A recurring cost posting | `expense.posted` | `detail.source` is `template`, actor `system` |
| A card purchase the sync shared | `expense.posted` | `detail.source` is `bank`, actor `system` |
| A card payment shared | `expense.posted` | `detail.source` is `card_payment` |
| A waiting bill getting its amount | `expense.amount_entered` | the bill starts to count now |
| A failed split fixed | `expense.fixed` | the expense starts to count now |
| An edit | `expense.posted` | `detail.supersedesId` is set |
| A void | `expense.voided` | |
| A payment between two people | `settlement.recorded`, `.edited`, `.voided` | the settlement row names `fromMemberId` and `toMemberId` |
| A business repaying a member | `reimbursement.recorded`, `.voided` | the row names `memberId` |
| Anything done by an agent | any of the above | `actor_token_id` is set |
| A CSV import | one `expense.posted` per row (`source: import`) plus one `import.applied` | |

Entries hold ids, not amounts. Like Activity, notifications look the amount
and description up from the expense row.

## What changes

### 1. What a person can turn on

Five switches, all off to start. Each person sets them once per group,
because a person has one member row in each group they are in.

| Switch | What it covers | Who can hear it |
| --- | --- | --- |
| **New expenses** | A new expense from any source: typed in, a recurring cost posting, a card purchase the sync shared, a card payment shared, an agent's add. Also a waiting bill getting its amount and a failed split being fixed, because that is when the charge starts to count. | Everyone in the group |
| **Edits** | An expense saved with changes (an edit writes a new version, so a save that changes nothing sends nothing). | Everyone in the group |
| **Removed expenses** | A void. | Everyone in the group |
| **Payments to or from me** | A payment recorded, edited or undone where you are the payer or the payee, and a business repaying you. | Only the two people in it |
| **What my agents do** | Anything one of your own agent tokens adds, edits or removes. Without this switch your agent's work counts as yours, and you never hear about your own actions. | Only the token's owner |

Question 5 is about the last switch.

**Who never gets a notification:**

- The person who made the change, unless it was their agent and they turned
  on "What my agents do".
- Anyone who has not joined the group: an invited email with no accepted
  invitation (`auth_user_id` is null, or `invite_cancelled_at` is set). A
  group can name someone by email before they agree to be in it. They must
  not get mail about its costs.
- Anyone removed from the group.

**What is never a notification:**

- **Incomes.** No `income.*` action, ever (hard rule).
- **What another member must not see.** Every action in `PRIVATE_TO_ACTOR`
  and `OWNER_ONLY` in `activity.ts`.
- **Inbox tasks.** `expense.needs_amount` and `bank_connection.needs_relink`
  are Inbox tasks. Telling someone about them twice is the creep the Inbox
  spec warns about.
- **Group housekeeping**, for now: people, rules, categories, accounts,
  tokens. These could be later switches; see "Later".
- **The old proposal actions** (`change_set.*`, `expense.proposed`,
  `expense.*_rejected`, and the rest). Nothing writes them now.

### 2. Where events come from: the audit log

Every change already writes an audit entry in its own transaction. So
notifications read the log; no feature calls anything new (Question 1).

A sweep runs every minute inside the server, next to the daily job:

1. Read audit entries from the last 24 hours that it has not handled yet.
2. Skip every action that is not on the notifications list (most of them).
3. For each one left, work out who could hear it (the table above), drop the
   people whose switch is off, and queue one row per person.
4. Mark the entry handled, whether or not anyone was queued.
5. Send what is ready (section 4).

Why "not handled yet" and not "everything after the last id": an audit id is
handed out when the row is inserted, but the row is only visible when its
transaction commits. A long transaction, like a CSV import, can commit after
a later id has already been read. A plain "after the last id" cursor would
skip it for good. Keeping a handled mark per entry, and looking back 24
hours, cannot skip one.

### 3. Settings → Notifications

A sixth Settings section, last in the nav:

```ts
{ slug: "notifications", label: "Notifications", about: "What you hear about, and how" }
```

The page `src/app/settings/notifications/page.tsx` uses `SettingsFrame` like
the others. It is the only Settings page about the person looking, not the
group, and it says so at the top: "Only you see these. They are for
Home, the group you are in."

It has:

- The five switches, as checkboxes (`components/ui/checkbox.tsx`), each with
  one line saying what it covers.
- **How:** "Email to alex@example.com", the member's email. In stage 1 this
  is the only way, so it is a line, not a choice. Stage 2 adds "Push to this
  phone" (Question 2).
- One Save button. A save that changes nothing writes nothing.

When `SMTP_URL` is not set (only possible outside production), the page
says "This server can't send mail, so these do nothing" and still saves.

### 4. The email

**Gathered for 5 minutes** (Question 3). A person's queued rows for one
group go out together once the oldest is 5 minutes old. An edit followed by
a second edit, or a bank sync that shares six card purchases, makes one
email, not six.

One change:

> **Subject:** Sam added Groceries · $120.00 · Home
>
> Sam added Groceries in Home on 12 Dec: $120.00, your share $60.00.
>
> See it: https://clementine.example.com/go/…/expenses/…
>
> You get this because you turned on "New expenses" for Home.
> Turn it off: https://clementine.example.com/notifications/off/…

Several:

> **Subject:** 4 changes in Home
>
> - Clementine posted Electricity: $88.40, your share $44.20
> - Sam's agent added Hardware store: $35.00, your share $17.50
> - Sam edited Groceries: now $120.00, your share $60.00
> - Sam paid you $200.00
>
> See them: https://clementine.example.com/go/…/activity

Rules for the words:

- Sentences come from `describe()` in `activity.ts`, so the email and the
  Activity page say the same thing. Amounts are formatted with
  `@abacus/core/money`.
- **What the mail shows** is Question 4. The recommendation is the
  description, the total and your own share.
- **A CSV import is one line**: "Sam imported 40 expenses", from
  `import.applied`. Its per-row `expense.posted` entries are skipped
  (Question 6).
- Each email names the group and why it was sent.
- **Turning it off from the mail.** The "Turn it off" link turns off that one
  switch for that member, without signing in. It carries a signed value
  (HMAC with `BETTER_AUTH_SECRET`) naming the member and the switch, and
  shows a page that says what was turned off, with a link to Settings. The
  mail also carries a `List-Unsubscribe` header pointing at the same link,
  so mail apps can show their own unsubscribe button.

### 5. Links that open in the right group

Today the group comes from the `abacus_group` cookie. A link to
`/expenses/<id>` from a mail about Home, opened while the browser is in a
business group, finds nothing.

So email links go through `/go/<householdId>/<path>`. It checks that the
person signed in has a live member row in that group, sets the cookie, and
redirects to `<path>`. Someone with no member row there lands on Home with
no change. A person who is signed out signs in first and comes back.

### 6. The module

Notifications are one folder that the rest of the app reaches only through
its front file, as the Inbox is:

```
apps/web/src/lib/notifications/
  index.ts          ← the only file other code imports
  events.ts         every audit action, and which switch it answers to, or "never"
  recipients.ts     who could hear an entry: joined, not removed, not the actor
  prefs.ts          the preference rows
  sweep.ts          reads the log, queues rows, marks entries handled
  send.ts           gathers a person's rows and hands them to a channel
  email.ts          the words of the email, and the mailer call
  notifications.test.ts
apps/web/src/app/settings/notifications/
  page.tsx, notifications-section.tsx, actions.ts
apps/web/src/app/notifications/off/[token]/page.tsx
apps/web/src/app/go/[group]/[...path]/route.ts
```

The whole public API:

```ts
// apps/web/src/lib/notifications/index.ts

export type Switch = "new_expense" | "expense_edited" | "expense_removed" | "payment" | "my_agents";
export type Preferences = { on: Record<Switch, boolean>; channel: "email" };

// The Settings page, its server action, and later the phone.
preferences(db, me): Promise<Preferences>
savePreferences(db, me, next): Promise<void>     // writes nothing if nothing changed

// The "Turn it off" link.
turnOffFromLink(db, signed): Promise<{ group: string; switch: Switch } | null>

// instrumentation.ts, every minute.
runSweep(db, now, deps: { send: Mailer; site: string }): Promise<SweepSummary>
```

Four functions. Features call none of them. A feature that changes
something already writes an audit entry; that is how notifications hear of
it.

**Every audit action has an answer.** `events.ts` maps each of the 81
`AUDIT_ACTIONS` to a switch or to `"never"`. A test fails when an action is
missing, the same way `activity.test.ts` fails when an action has no
sentence. So adding an audit action forces a decision about notifications in
the same change, and the default is a reviewer seeing the word `never`.

**Keeping the boundary:** a test in `notifications.test.ts` reads every file
under `src` and fails if one outside `lib/notifications` and the three app
folders above imports anything but `lib/notifications/index`. The repo has no
linter, so a test is the enforcement.

### 7. Running the sweep

`src/instrumentation.ts` starts a second timer with the existing
`scheduleDailyJob` helper: first run after 10 s, then every 60 s. One
`ABACUS_NOTIFICATIONS=0` turns it off, like `ABACUS_DAILY_JOB=0`. Two
servers running the sweep at once is safe: the handled mark and the queue
rows are unique, and a row is claimed `FOR UPDATE SKIP LOCKED` before it is
sent.

Pages and API routes do not run the sweep. A server that sleeps when idle
sends its mail when it wakes.

## Data

```
notification_preference           one row per save; the newest per member counts
  id              uuid
  household_id    uuid
  member_id       uuid
  new_expense     boolean
  expense_edited  boolean
  expense_removed boolean
  payment         boolean
  my_agents       boolean
  channel         text            'email' in stage 1
  supersedes_id   uuid null
  created_at      timestamptz

notification_handled              which audit entries the sweep has read
  audit_id        bigint primary key
  handled_at      timestamptz

notification_queue                one row per person per entry
  id              uuid
  household_id    uuid
  member_id       uuid
  audit_id        bigint
  switch          text
  channel         text
  queued_at       timestamptz
  sent_at         timestamptz null
  failed_at       timestamptz null
  attempts        integer
  last_error      text null
  unique (audit_id, member_id, channel)
```

- **Preferences follow the history rule.** A save writes a new row whose
  `supersedes_id` points at the old one, and an audit entry
  `notification.preferences_changed`. That action goes in `AUDIT_ACTIONS`,
  gets a sentence in `activity.ts`, and goes in `PRIVATE_TO_ACTOR`: nobody
  else needs to see what Alex chose. A member with no row has every switch
  off.
- **The queue is a queue, not history.** `sent_at`, `failed_at` and
  `attempts` change in place, as `bank_connection.status` does. Sending
  writes no audit entry; the entry that caused it already exists.
- **Retries:** a failed send is tried again on the next three sweeps, then
  marked failed, and the server log says why. It is never sent twice once
  `sent_at` is set.
- **Clearing old rows:** handled marks and sent queue rows older than 30
  days are deleted by the daily job. They hold ids only.
- **Deploy:** the migration marks every audit entry that exists as handled,
  so turning the feature on does not send a day of old changes. No row data
  changes, so no `db:counts` step.

## API, phone, agent

- **Stage 1 adds no API route.** Settings is a web page and a server action.
- **Stage 2, if Question 2 goes that way:** `GET` and `PUT
  /api/v1/notifications/preferences`, and `POST` and `DELETE
  /api/v1/push-devices` for the phone's push token. Each goes in
  `openapi.ts` and `Models.swift` in the same change.
- **Agents get no tool.** An agent should not change what a person is told
  about what that agent does.

## Tests

Written first, against PGlite:

- **Every action has an answer:** each of `AUDIT_ACTIONS` is in `events.ts`.
- **Incomes never notify:** every `income.*` action maps to `never`. Then an
  end-to-end run: with every switch on for Alex and Sam, Sam records,
  changes and removes an income and changes its share mode; the sweep queues
  nothing.
- **Private entries never notify:** each action in `PRIVATE_TO_ACTOR` and
  `OWNER_ONLY` maps to `never`.
- Each switch: doing the thing queues exactly one row for a member with the
  switch on, and none with it off.
- A recurring cost posting on the default split queues a new-expense row
  for Alex and Sam if they turned it on, and nothing in the Inbox.
- The actor hears nothing about their own change. With "What my agents do"
  on, Alex hears about Alex's agent.
- A payment from Sam to Alex reaches Alex and, if Alex recorded it, not
  Alex. Nobody else in a three-person group.
- An invited person who has not accepted, and a removed member, get
  nothing.
- **The long transaction:** an entry inserted with a lower id and committed
  after the sweep has read a higher one is still queued on the next sweep.
- Running the sweep twice queues nothing new and sends nothing twice.
- Gathering: three rows within 5 minutes make one mail; a row 6 minutes
  after the first makes a second.
- An import of 40 rows makes one line.
- A save that changes nothing writes no preference row and no audit entry.
- The "Turn it off" link turns off one switch, and a changed or wrong
  signature does nothing.
- `/go/<group>/…` sets the cookie only for a group the person is in.
- The boundary test from section 6.
- Playwright: Alex turns on "New expenses", Sam adds an expense, the sweep
  runs with a stand-in mailer, and the stand-in holds one mail for Alex that
  names the expense.

## Questions

### 1. Where should events come from?

Notifications need to hear about new expenses, edits, voids and payments.
Those changes happen in at least seven files: `expenses.ts` (adds, edits,
voids, recurring costs), `bank.ts` and `card-payments.ts` (purchases the
sync shares), `transfer.ts` (imports), `balance.ts` (payments) and
`owed-back.ts` (repayments). Every one of them already calls `writeAudit` in
the same transaction.

- **A, read the audit log (recommended).** The sweep reads new entries and
  decides. No feature changes. A new feature that writes audit entries is
  covered by the "every action has an answer" test, which forces a decision.
  *Cost:* notifications depend on what audit entries say. If an entry is
  missing a field the email needs, the fix is in that entry. The sweep has
  to handle late commits (section 2). Mail goes out up to a minute after the
  change, plus the gathering window.
- **B, features call `notify(tx, event)`**, the way they call the Inbox's
  `post`. *Cost:* a new call in each of the seven files, and in every
  future one. Forgetting it fails silently: nobody is told, and no test
  notices unless someone wrote one for that path. It also writes the same
  fact twice in one transaction, once for the log and once for
  notifications.

The brief asked for "a small module that features call with an event".
A keeps the small module and its front file. It changes who calls it: the
timer, not each feature.

### 2. How should notifications reach people in stage 1?

The app can be self-hosted, so each channel's cost to someone running their
own server matters.

- **Email** works on every production server today: `SMTP_URL` is required
  already. Nothing new to set up.
- **iOS push** goes from the server to Apple (APNs). It needs a `.p8` key,
  key id and team id from a paid Apple Developer account ($99 a year), and
  it only reaches an app built with that team's bundle id. A self-hoster
  using an app built by someone else cannot push to it at all, unless that
  someone runs a relay that every self-hosted server sends through. The
  relay would see every phone's push token and the text of every
  notification. The phone also needs new code: asking permission,
  registering the token, and a route to store it.
- **Browser push** (Web Push) needs a pair of VAPID keys, made once with
  one command, and a service worker. On an iPhone it works only for a site
  added to the home screen (iOS 16.4 and later).

The options:

- **A, email now; iOS push in stage 2, shown only when `APNS_*` keys are
  set (recommended).** This is how bank connections work: hidden without
  Plaid keys. *Cost:* in stage 1 nothing appears on a phone's lock screen.
  An email per change can feel like a lot, which Question 3 addresses.
- **B, email and iOS push together now.** *Cost:* roughly double the work:
  the APNs client, the phone's permission flow, two API routes, the token
  table, and testing on a real device (a simulator cannot receive real
  pushes). Self-hosters without an Apple account see a choice they can't
  use, unless it is hidden.
- **C, browser push instead of email.** *Cost:* a service worker the app
  does not have, and only for people who allow it in each browser. iPhone
  users must add the site to the home screen first. Mail reaches everyone
  with no setup.

### 3. When should the mail be sent?

- **A, gathered for 5 minutes, one mail per person per group
  (recommended).** *Cost:* up to 6 minutes late. A burst of changes reads
  as a list, not a series.
- **B, one mail per change, as soon as the sweep sees it.** *Cost:* a bank
  sync that shares six card purchases sends six mails. People turn it off.
- **C, once a day, as a digest.** *Cost:* a day late. Good for "what
  changed", bad for "Sam just paid you". Could be added later as a per-person
  choice beside A.

### 4. What should the mail show?

Mail leaves the server. It passes through the host's SMTP provider and sits
in the person's inbox.

- **A, the description, the total and your own share (recommended).**
  "Sam added Groceries: $120.00, your share $60.00." The person can tell
  from the mail alone whether it matters. *Cost:* amounts and descriptions
  are stored by the mail provider. Under a split by income, the total and
  your share together show the ratio; the Ledger already shows the same
  people the same thing.
- **B, only that something changed, and a link.** "Sam added an expense in
  Home." *Cost:* every mail needs a click to be useful, which is most of
  the reason to send it.

### 5. How should an agent's writes be handled?

An agent token acts for one member. Today the audit entry names the member
and the token.

- **A, a switch of its own, "What my agents do", for your own agents
  (recommended).** Another member's agent is covered by the other switches,
  and the mail says "Sam's agent added…". *Cost:* a fifth switch. Your own
  agent's adds are covered only by this switch, not by "New expenses".
- **B, an agent is its member.** Your own agent's writes never notify you,
  like your own clicks. *Cost:* the one thing most worth hearing about,
  something done for you that you did not watch, is never sent.
- **C, every agent write by anyone, as its own switch.** *Cost:* two
  switches overlap. Sam's agent adding an expense answers to both "New
  expenses" and "Agents", and the person must work out which mail they get.

### 6. What about many changes at once?

A CSV import writes one `expense.posted` per row. The bank sync may share
several card purchases in one run.

- **A, an import is one line; synced purchases are new expenses
  (recommended).** "Sam imported 40 expenses." Each shared card purchase is a
  new expense, gathered by Question 3. *Cost:* the import line does not list
  what came in, only links to Activity.
- **B, leave imports out.** *Cost:* 40 new expenses arrive and nobody who
  asked to hear about new expenses is told.
- **C, one line per row.** *Cost:* a 40-line mail.

## Later

- **iOS push**, if Question 2 is A.
- **A daily digest** as a per-person choice beside the gathered mail.
- **Group housekeeping switches:** a split rule changed, someone joined or
  left. These change who pays what in future, so some people will want them.
  Each is a row in `events.ts` and a switch.
- **The same switches for every group at once.** Today a person in two
  groups sets each one.

## What could go wrong

- **An income leaks.** The worst failure. Guarded three ways: `income.*`
  maps to `never` with a test; an end-to-end test with every switch on
  shows nothing queued; and the email's words come from `describe()`, which
  never shows an income amount. A new action that mentions an income in its
  detail, and is mapped to a switch by mistake, would get past the first
  two. Review of `events.ts` is the last guard.
- **Mail to someone who never joined.** A member row exists before the
  invited person accepts. The recipients check is the guard, with a test.
- **The sweep falls behind or stops.** If the timer dies, nobody is told and
  nothing on screen shows it. The ops report (`ops-report.ts`) could count
  queue rows older than an hour; that is not in this spec.
- **Mail lands in spam.** A self-hosted server sending from a domain
  without SPF and DKIM will often be filtered. `docs/self-hosting.md`
  already assumes a working SMTP account; it should add a line on this.
- **Too much mail.** A busy household with "New expenses" on gets a mail
  most days. Gathering helps. The off link in every mail is the escape.
- **An audit entry changes shape.** Notifications now read audit entries
  that were written only for Activity. Renaming a `detail` field breaks
  the email's words for that event. The per-switch tests catch it for the
  events they cover.
- **Five minutes plus a minute is slow** for "Sam paid you". It is mail,
  not chat.
- **The off link is a key.** Anyone holding the mail can turn that switch
  off. It can only turn a switch off, never on, and only one.

## Not verified

- Nothing was run. The boards are drawings in the app's colours, not
  captures.
- The audit entries listed under "Today" were read from `expenses.ts`
  (lines ~270–300 and ~390–400, the void at ~686) and `activity.ts` on
  2057d40. I did not read every caller in `bank.ts`, `card-payments.ts` and
  `owed-back.ts`; I am relying on them reaching `createExpense` and
  `writeAudit` as the Inbox spec found.
- The count of 81 actions is from `AUDIT_ACTIONS` on 2057d40.
- That a production server without `SMTP_URL` cannot send any mail is from
  `createMailer()` in `mail.ts`, which throws when called. I did not check
  whether the server refuses to start without it, or only fails when it
  first tries to send.
- The `card_payment` source is from `EXPENSE_SOURCES` in `schema.ts`; I did
  not read which actor `card-payments.ts` records for it.
- The APNs, Web Push and iOS 16.4 facts are from general knowledge, not
  checked against Apple's current documents. Whether the iOS app is on the
  App Store or TestFlight is not recorded in the repo; the README only
  describes building it in Xcode.
- That `audit_log.at` is the transaction's start time, which matters for the
  late-commit case, follows from `defaultNow()` and Postgres's `now()`. Not
  tested.
