# Notifications: push to the phone, each person chooses what

## Status

**Decided 2026-12-13.** No question is open. Nothing is built.

Decisions:

- **Question 6, 2026-12-13: the switches live on the phone only.** "Phone
  only". This went against the recommendation (the phone, plus a read-only
  section in web Settings). The app's Notifications screen is the only
  place that shows or changes them. Web Settings does not change, and the
  web app has no notifications page.

- **Question 5, 2026-12-13: your own agent's changes reach you.** "Yes,
  notify me". As recommended. A change made through one of your agent
  tokens counts as someone else's, under the normal switches: "Your agent
  added Hardware store: $35.00, your share $17.50". Only a change you make
  yourself, in the web app or the phone, is left out.

- **Question 4, 2026-12-13: show amounts.** "Show amounts". As recommended.
  A push about one change shows the description, the total and your own
  share: "Sam added Groceries: $120.00, your share $60.00". A payment to you
  shows its amount. A summary names expenses without amounts, so it fits.

- **2026-12-13: at most one Clementine notification at a time.** "There can
  at most be one notification from Clementine at once. If there are multiple,
  we just aggregate the message." A new push replaces the one already on the
  phone (`apns-collapse-id`) and sums up everything the person has not seen
  yet: the old changes and the new ones together. Opening the app clears it
  and starts the count again.
- **Question 3, 2026-12-13: once a minute.** "Once a minute". As
  recommended. The sender runs every minute and sends each person one push
  per group, counting what is waiting. A bank sync that shares six card
  purchases makes one push. There is no `pg_notify` listener.

- **Question 1, 2026-12-13: features call `notify` explicitly.** "I think
  calling notify explicitly is better." "Yes, use notify". This went against
  the recommendation (read the audit log). Each feature calls
  `notify(tx, householdId, event)` in the transaction that makes the change,
  the way it calls the Inbox's `post`. It is lighter: no scan of the audit
  log, no handled marks, no late-commit problem, and no map of all 81 audit
  actions. A forgotten call is guarded by a match test against the audit log.
- **Question 2, 2026-12-13: each server pushes with its own Apple key.**
  "Server's Apple key". As recommended. The server sends pushes to Apple
  itself, signed with the key in `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`
  and `APNS_TOPIC`. The hosted server has the owner's key. A self-hoster gets
  notifications only by building the app under their own Apple Developer
  account. A server without the keys sends nothing, and the app says "This
  server can't send notifications". There is no relay and the app does not
  check for itself in the background.
- **2026-12-13: push notifications on the phone app only. No email.** "I
  don't think we should send emails. These should only be push notifications
  on the mobile app." This went against the earlier recommendation (email in
  stage 1, push later). Notifications reach a person only through the iOS
  app. Someone without the app gets none. The email, its "Turn it off" link
  and the `/go/<group>` links leave the spec.
- **2026-12-13: a push needs the app and the person's say-so.** "They only
  get pushed if the app is installed and the notification settings are
  enabled." A person gets a notification only if the Clementine app is
  installed and signed in on their phone, they turned the switch on, and iOS
  allows Clementine's notifications.
- **2026-12-13: no "What my agents do" switch.** "I don't think we need a
  notification for 'what my agents do'." An agent can only add, edit and
  void expenses (`add_expense`, `edit_expense`, `void_expense` in
  `mcp.ts`), so the other switches already cover everything it does. Whether
  your own agent's changes reach you: they do (Question 5).

Decided by the owner while the Inbox was specced
(`docs/specs/2026-12-13-inbox.md`):

- **Notifications are not the Inbox.** The Inbox holds only things someone
  has to act on. A notification only says that something happened. The two
  share no table, no code and no button.
- **Each person chooses for themselves, in Settings.** "Controlled for each
  individual in settings." Those settings are in the phone app (Question 6).
- **Off until a person turns it on.** A new charge is announced only to
  "people who turned it on".
- **A recurring cost on the default split is a new charge like any other.**
  Its only signal is the new-expense notification, for the people who chose
  it.

One hard rule, not open to a question:

- **Never anything about an income.** Incomes are private. There is no
  income event kind, `incomes.ts` may not import the module, and a test
  enforces both.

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
>
> "I don't think we should send emails. These should only be push
> notifications on the mobile app."

## Today

Nothing tells anyone that something changed. To know that Sam added a
charge, Alex opens the app and reads Activity or the Ledger.

What exists that this builds on:

| Piece | Where | What it gives us |
| --- | --- | --- |
| The audit log | `src/lib/audit.ts`, table `audit_log` | Every change writes one entry in the same transaction (`writeAudit`). Notifications do not read it; the match test does. |
| Activity | `src/lib/activity.ts` | `describe()` turns an entry into a sentence ("Sam's agent added Groceries"). The push uses the same wording. `PRIVATE_TO_ACTOR` and `OWNER_ONLY` say which changes other people must not see. |
| The Inbox's pattern | `docs/specs/2026-12-13-inbox.md` | Features call `post(tx, …)` inside the transaction that changes the thing. `notify` works the same way. |
| The daily job | `src/lib/daily-job.ts`, started in `src/instrumentation.ts` | A timer inside the server (first run after 10 s, then hourly). |
| Device tokens | `src/lib/api-tokens.ts`, Settings → Agents → Devices | The phone signs in with a server address and an `abk_` token. A token belongs to one member row, so **one phone sign-in is one group**. |
| Sealed secrets | `src/lib/secret-box.ts`, `ABACUS_ENCRYPTION_KEY` | How bank access tokens are stored. |
| The phone | `apps/ios`, bundle id `app.abacus.ios` | Two tabs, Balance and Expenses. It has no push code, no push entitlement, no notification permission, and no development team set in the project. |

Where the changes on offer happen today, each next to the `writeAudit` call
that records it:

| Change | File and function | Audit action written there |
| --- | --- | --- |
| A recurring cost posting | `expenses.ts`, `postDue` (~line 290) | `expense.posted` / `expense.unassigned`, `source: template` |
| A new expense, or an edit | `expenses.ts`, `createExpense` (~line 398) | `expense.posted` / `expense.unassigned`; an edit has `supersedesId` |
| A waiting bill getting its amount, or a failed split fixed | `expenses.ts`, `settle` (~line 579) | `expense.amount_entered`, `expense.fixed` |
| A void | `expenses.ts`, `voidExpense` (~line 686) | `expense.voided` |
| A shared card payment taken back | `card-payments.ts`, `setStillShared` (~line 95) | `expense.voided` |
| A payment recorded, undone, edited | `balance.ts` (~lines 145, 172, 221) | `settlement.recorded`, `.voided`, `.edited` |
| A business repaying a member | `owed-back.ts` (~lines 129, 157) | `reimbursement.recorded`, `.voided` |
| A CSV import | `transfer.ts` (~line 341) | `import.applied` |

The bank sync (`bank.ts`) and card payments add expenses through
`createExpense` and fill bills through `enterAmount` (which calls `settle`),
so they need no call of their own. Agents reach the same functions through
MCP.

## What changes

### 1. What a person can turn on

Four switches, all off to start. Each person sets them once per group,
because a person has one member row in each group they are in.

| Switch | What it covers | Who can hear it |
| --- | --- | --- |
| **New expenses** | A new expense from any source: typed in, a recurring cost posting, a card purchase the sync shared, a card payment shared, an agent's add, an import. Also a waiting bill getting its amount and a failed split being fixed, because that is when the charge starts to count. | Everyone in the group |
| **Edits** | An expense saved with changes (an edit writes a new version, so a save that changes nothing sends nothing). | Everyone in the group |
| **Removed expenses** | A void, including a shared card payment taken back. | Everyone in the group |
| **Payments to or from me** | A payment recorded, edited or undone where you are the payer or the payee, and a business repaying you. | Only the two people in it |

An agent's change answers to the same switch as a person's, and the
notification says "Sam's agent added…".

**Who never gets a notification:**

- The person who made the change themselves, in the web app or the phone.
  A change made through their own agent token does reach them (Question 5):
  the event's `by` has `tokenId` set, and the recipients check lets it
  through.
- Anyone who has not joined the group: an invited email with no accepted
  invitation (`auth_user_id` is null, or `invite_cancelled_at` is set).
- Anyone removed from the group.
- Anyone with no phone registered for that group. There is no other way to
  reach them.

**What is never a notification:**

- **Incomes.** There is no income kind, and `incomes.ts` cannot import the
  module (hard rule).
- **What another member must not see.** Nothing in `PRIVATE_TO_ACTOR` or
  `OWNER_ONLY` in `activity.ts` gets a kind: sorting your own card
  transactions, card payments before they are shared, sign-ins that matched
  nobody.
- **Inbox tasks.** A bill waiting for its amount and a broken bank login are
  Inbox tasks. Telling someone about them twice is the creep the Inbox spec
  warns about.
- **Group housekeeping**, for now: people, rules, categories, accounts,
  tokens. See "Later".

### 2. Features call `notify`

Each place in the "Today" table calls `notify` right next to its
`writeAudit`, with the same transaction:

```ts
await writeAudit(tx, { householdId, actor, action: "expense.posted", entity: { type: "expense", id: row.id }, detail });
await notify(tx, householdId, { kind: "expense_added", expenseId: row.id, by: actor });
```

`notify` writes one `notification_event` row and returns. It does not look
up who will hear it, read preferences or call Apple; that would slow every
expense save, and a call to Apple cannot be undone if the transaction rolls
back. If the change rolls back, the event goes with it. If it commits, the
event is there for the sender.

The calls, 11 in 5 files:

| File | Where | Kind |
| --- | --- | --- |
| `expenses.ts` | `postDue`, the posted insert (not the waiting-bill insert, which is an Inbox task) | `expense_added` |
| `expenses.ts` | `createExpense` | `expense_added`, or `expense_edited` when it replaces a version. **None when the event is an import row.** |
| `expenses.ts` | `settle` | `expense_added` (the charge starts to count) |
| `expenses.ts` | `voidExpense` | `expense_removed` |
| `card-payments.ts` | `setStillShared`, the void | `expense_removed` |
| `balance.ts` | record, edit, undo a settlement | `payment` with `change: "recorded" \| "edited" \| "undone"` |
| `owed-back.ts` | record, undo a repayment | `payment` |
| `transfer.ts` | after the import is applied | `import` with the count |

**The match test** guards a forgotten call. The audit log already records
every change. After a mixed run through all of the paths above, the test
compares, one for one, the audit entries that should notify (`expense.posted`
not from an import, `expense.unassigned`, `expense.amount_entered`,
`expense.fixed`, `expense.voided`, `settlement.*`, `reimbursement.*`,
`import.applied`) with the `notification_event` rows. A path that writes the
audit entry but forgets `notify` fails it. The audit log is read only by the
test, never by the module.

### 3. Sending

A sender runs every minute inside the server, next to the daily job:

1. Take the events not yet sent, oldest first, `FOR UPDATE SKIP LOCKED`, so
   two servers never take the same one.
2. For each event, work out who could hear it (the table in section 1), and
   drop the people whose switch is off or who have no phone for that group.
3. For each person and phone with something new, gather **everything not
   yet seen**: the new events, plus the events in earlier pushes to that
   phone since the person last opened the app (`push_device.seen_at`).
4. Send one push per phone that sums all of it up, with the same
   `apns-collapse-id` every time, so it replaces the one already there.
   Write one `notification_push` row per push, and mark the events sent.

So there is never more than one Clementine notification on a phone. A phone
with nothing new gets nothing, even if its last push is still showing.

The words are worked out at send time, from the rows as they are then. An
expense added and then removed before the person looks is said as both.

### 4. The phone

Today the app has no push code. It needs:

- **The Push Notifications capability** in the Xcode project
  (`aps-environment` entitlement). This needs a development team, which the
  project does not set today.
- **Asking permission at the right moment.** Not at sign-in. The first time
  the person turns on a switch, iOS asks "Clementine would like to send you
  notifications". If they say no, the switches stay on in the server but
  nothing arrives, and the screen says so, with a link to iOS Settings.
- **Registering the phone.** After permission, the app gets an APNs device
  token from iOS and sends it with `POST /api/v1/push-devices`. It sends it
  again whenever iOS gives a new one, and calls `DELETE` on sign-out.
- **A Notifications screen**, the four switches with one line each, reached
  from a gear in the toolbar beside Sign out. It reads and saves through
  `GET` and `PUT /api/v1/notifications/preferences`. It says at the top:
  "Only you see these. They are for Home." This is the only place the
  switches appear (Question 6); web Settings has nothing about them.
- **"This server can't send notifications"** in place of the switches when
  the server has no Apple key. The preferences route says whether it can.
- **Saying it has been seen.** Whenever the app comes to the front, it
  clears Clementine's notification from the phone
  (`removeAllDeliveredNotifications`) and calls
  `POST /api/v1/notifications/seen`, which sets `seen_at` on this phone's
  row. The next push starts a fresh count.
- **Opening the right place on a tap.** A push about one expense opens the
  Expenses tab; about one payment, Balance; a summary of several, Expenses.
  The app has no screen for one expense yet, so the tap does not go further.

A phone signed in to Home gets notifications for Home only. To hear about a
second group, a person signs that phone in to it, which the app does not
support today (one server address and one token per install). That is in
"Later".

### 5. The push

**At most one notification on the phone, checked once a minute** (Question
3 and the one-at-a-time rule). If one change is unseen, Alex gets its
sentence. If several are, the push sums them up, and each new push replaces
the last.

One change:

> **Clementine** · Home
> Sam added Groceries: $120.00, your share $60.00

A minute later Sam adds two more, and Alex has not opened the app. The
first push is replaced by:

> **Clementine** · Home
> 3 changes: Groceries, Electricity and Hardware store

Many:

> **Clementine** · Home
> 9 changes: Groceries, Electricity, Hardware store and 6 more. Sam paid you
> $200.00.

Payments to you are named on their own, after the expenses, because they are
about you. A summary lists at most three expenses by name, then "and N
more", so it fits in the four lines the lock screen shows.

Rules for the words:

- They follow the wording of `describe()` in `activity.ts`, so the push and
  the Activity page say the same thing. The module has its own sentences
  for its five kinds, because it has events, not audit entries. Amounts are
  formatted with `@abacus/core/money`.
- **Amounts show** (Question 4): one change gives the description, the
  total and your own share. A payment to you gives its amount. A summary
  names expenses without amounts.
- **An import is one line**: "Sam imported 40 expenses".
- Every push carries `apns-collapse-id: clementine`, so iOS shows only the
  newest. One phone sign-in is one group, so one id per phone is enough.

**How it reaches Apple** (Question 2): the server sends HTTP/2 requests to
APNs itself, with a JWT signed by its own `.p8` key, and `APNS_TOPIC` (the
app's bundle id, `app.abacus.ios` on the hosted server) as the topic. The key
is read once at start and never logged. If APNs answers that a device token
is no longer valid (status 410), the device row is marked gone and nothing is
sent to it again.

### 6. Turning it off

- In the app, on the Notifications screen.
- In iOS Settings → Clementine → Notifications. The server cannot see this.
  It keeps sending; iOS drops them.
- Signing out of the app removes the phone's registration.
- Revoking the phone's device token in Settings → Agents → Devices removes
  its registration in the same transaction.

### 7. The module

Notifications are one folder that the rest of the app reaches only through
its front file, as the Inbox is:

```
apps/web/src/lib/notifications/
  index.ts          ← the only file other code imports
  events.ts         the notification_event table
  recipients.ts     who could hear an event: joined, not removed, not the actor, has a phone
  prefs.ts          the preference rows
  devices.ts        registered phones
  send.ts           takes events, gathers per person, one push each
  apns.ts           the words of the push, and the call to Apple
  notifications.test.ts
apps/web/src/app/api/v1/notifications/preferences/route.ts
apps/web/src/app/api/v1/push-devices/route.ts
```

The whole public API:

```ts
// apps/web/src/lib/notifications/index.ts

// A closed list, in this file, so a reviewer sees every kind in one place.
export type NotifyEvent =
  | { kind: "expense_added"; expenseId: string; by: Actor }
  | { kind: "expense_edited"; expenseId: string; replaces: string; by: Actor }
  | { kind: "expense_removed"; expenseId: string; by: Actor }
  | { kind: "payment"; settlementId?: string; reimbursementId?: string; change: "recorded" | "edited" | "undone"; by: Actor }
  | { kind: "import"; batchId: string; count: number; by: Actor };
// `Actor` is audit.ts's: a member (with the agent token, if any) or the system.

// Called by features, inside the transaction that makes the change.
notify(tx, householdId, event): Promise<void>

// The phone's routes. The web app does not call them (Question 6).
preferences(db, me): Promise<{ on: Record<Switch, boolean>; phones: number; canPush: boolean }>
savePreferences(db, me, next): Promise<void>        // writes nothing if nothing changed

// The phone's routes. `via` is the device token the phone signed in with.
registerPhone(db, me, via, apnsToken, environment): Promise<void>
forgetPhone(tx, me, via): Promise<void>             // also called when the device token is revoked
markSeen(db, me, via): Promise<void>                // the app came to the front; the count starts again

// instrumentation.ts, every minute.
sendPending(db, now, deps: { push: Pusher }): Promise<SendSummary>
```

Seven functions. Features call one, `notify`. The caller says what happened
and who did it. The module decides who hears it, whether their switch is on,
the words, gathering, and the call to Apple.

Adding a kind means adding it to `NotifyEvent` in `index.ts`, with a switch it
answers to. That keeps every kind in one place, so a reviewer can refuse one
that would leak something private.

**Keeping the boundary:** a test in `notifications.test.ts` reads every file
under `src` and fails if:

- a file outside `lib/notifications` and the two route folders imports
  anything but `lib/notifications/index`, or
- `incomes.ts` imports `lib/notifications` at all.

The repo has no linter, so a test is the enforcement.

**A stand-in for Apple.** `Pusher` is a function, like `Mailer` in
`mail.ts`. Tests and `pnpm check:live` use one that keeps what it was given,
the way `testing/fake-plaid.ts` stands in for Plaid. Tests never call Apple.

### 8. Running the sender

`src/instrumentation.ts` starts a second timer with the existing
`scheduleDailyJob` helper: first run after 10 s, then every 60 s. It starts
only when the server has an Apple key, and `ABACUS_NOTIFICATIONS=0` turns it
off, like `ABACUS_DAILY_JOB=0`. With no key, `notify` still writes events,
and the daily job deletes them after 30 days.

Pages and API routes do not run the sender. A server that sleeps when idle
sends its pushes when it wakes.

## Data

```
notification_event                one row per notify call
  id              uuid
  household_id    uuid
  kind            text
  entity_id       text            the expense, settlement, reimbursement or import batch
  replaces_id     text null       for an edit, the version it replaced
  detail          jsonb           { change } for a payment, { count } for an import
  actor_kind      text            as audit_log
  actor_member_id uuid null
  actor_token_id  uuid null
  created_at      timestamptz
  sent_at         timestamptz null

notification_push                 one row per push sent or tried
  id              uuid
  household_id    uuid
  member_id       uuid
  device_id       uuid
  event_ids       uuid[]
  sent_at         timestamptz null
  failed_at       timestamptz null
  attempts        integer
  last_error      text null

notification_preference           one row per save; the newest per member counts
  id              uuid
  household_id    uuid
  member_id       uuid
  new_expense     boolean
  expense_edited  boolean
  expense_removed boolean
  payment         boolean
  supersedes_id   uuid null
  created_at      timestamptz

push_device                       one row per phone sign-in that allowed notifications
  id              uuid
  household_id    uuid
  member_id       uuid
  api_token_id    uuid            the device token the phone signed in with
  apns_token      text            sealed with secret-box
  environment     text            'production' or 'sandbox' (a debug build)
  created_at      timestamptz
  seen_at         timestamptz null   the last time the app came to the front
  gone_at         timestamptz null   set on sign-out, token revoked, or APNs 410
  unique (api_token_id) where gone_at is null
```

- **Events are a queue, not history.** The audit log is the history.
  `sent_at` is set once, in place. `notify` writes no audit entry; the
  change already wrote one.
- **Preferences follow the history rule.** A save writes a new row whose
  `supersedes_id` points at the old one, and an audit entry
  `notification.preferences_changed`. That action goes in `AUDIT_ACTIONS`,
  gets a sentence in `activity.ts`, and goes in `PRIVATE_TO_ACTOR`. A member
  with no row has every switch off.
- **A phone is registered once per sign-in.** A new APNs token for the same
  sign-in marks the old row gone and adds a new one. Registering and
  forgetting write audit entries `push_device.registered` and
  `push_device.removed`, also private to the actor.
- **The APNs token is sealed**, like bank access tokens, and never logged.
- **Retries:** a push that fails is tried again on the next three minutes,
  then marked failed, and the server log says why. Nothing is sent twice
  once `sent_at` is set.
- **Clearing old rows:** sent events and push rows older than 30 days are
  deleted by the daily job. They hold ids only.
- **Deploy:** a plain migration adding four tables. There is no backlog:
  events exist only from the first `notify`. No row data changes, so no
  `db:counts` step. The hosted server needs `APNS_KEY`, `APNS_KEY_ID`,
  `APNS_TEAM_ID` and `APNS_TOPIC` set. `.env.selfhost.example` lists them,
  blank, and `docs/self-hosting.md` gets a short section: what they are,
  that they need your own Apple Developer account and your own build of the
  app, and that without them notifications are off.

## API, phone, agent

- `GET` and `PUT /api/v1/notifications/preferences`: the four switches, how
  many phones are registered for this member, and whether this server can
  push.
- `POST /api/v1/push-devices` with `{ apnsToken, environment }` registers the
  phone signed in with this device token. `DELETE /api/v1/push-devices`
  forgets it.
- `POST /api/v1/notifications/seen` sets `seen_at` on this phone's row. It
  writes no audit entry: it changes nothing anyone else can see, and it
  happens every time the app opens.
- Each goes in `openapi.ts` and `Models.swift` in the same change.
- **Agents get no tool.** MCP tokens cannot call `/api/v1` (each token kind
  looks only for its own prefix), and an agent should not change what a
  person is told.

## Tests

Written first, against PGlite:

- **The match test** (section 2): after a mixed run through `postDue`,
  `createExpense` (by hand, by an agent, from the bank sync, from a card
  payment, as an edit), `enterAmount`, `fixUnassigned`, `voidExpense`,
  `setStillShared`, the three settlement paths, the two repayment paths and
  an import, the notifying audit entries and the `notification_event` rows
  match one for one.
- **Incomes never notify:** with every switch on and a phone registered for
  Alex and Sam, Sam records, changes and removes an income and changes its
  share mode; no event is written and the stand-in pusher gets nothing.
- **The boundary test** (section 7), including `incomes.ts`.
- **A rollback leaves nothing:** a change whose transaction fails writes no
  event.
- Each switch: an event sends exactly one push to a member with the switch
  on and a phone, and none with it off, or with no phone.
- A recurring cost posting on the default split pushes to Alex and Sam if
  they turned on new expenses, and adds nothing to the Inbox.
- A waiting bill posting writes no event; entering its amount writes one.
- The actor hears nothing about their own change.
- Alex's own agent adds an expense: Alex, with "New expenses" on, gets
  "Your agent added…". Sam gets "Alex's agent added…".
- An agent's change answers to the same switch and says "Sam's agent".
- A payment from Sam to Alex, recorded by Sam, reaches Alex and nobody else
  in a three-person group.
- An invited person who has not accepted, and a removed member, get
  nothing.
- An import of 40 rows writes one event, not 40.
- Running the sender twice sends nothing twice. Two senders at once send
  each event once.
- Three events in one minute make one push that counts them.
- **One at a time:** one event, then two more a minute later with no
  `seen` call between, make a second push that names all three, with the
  same collapse id. After `seen`, the next push names only what came after.
- A minute with nothing new sends nothing, even with unseen changes.
- A summary of nine expenses names three and says "and 6 more", and names a
  payment to you on its own.
- An APNs 410 marks the phone gone. Revoking the device token marks it gone
  in the same transaction. Signing out does too.
- A save that changes nothing writes no preference row and no audit entry.
- `openapi.test.ts` covers the four new routes.
- There is no Playwright story: the web app's pages do not change
  (Question 6), so `e2e/household.spec.ts` stays as it is. The phone's
  side is checked by hand on a real device, since
  a simulator cannot get a push from APNs.

## Questions

### 1. Decided 2026-12-13: features call `notify` (B)

See Status. This went against the recommendation. ~~Where should events
come from?~~

- **A, read the audit log (was recommended).** A sweep reads new audit
  entries every minute and decides. No feature changes. *Cost:* a table of
  handled marks, a 24-hour look-back, care for a long transaction that
  commits after a later entry was read, and a map of all 81 audit actions.
- **B, features call `notify(tx, event)` (chosen).** *Cost:* 11 calls in 5
  files, and one in every future place that should notify. A forgotten call
  fails silently, except for the paths the match test runs.

### 2. Decided 2026-12-13: each server holds its own Apple key (A)

See Status. ~~How does a self-hosted server push to the app?~~ Apple lets a
server push to an app only with a `.p8` key from the Apple Developer team
that publishes that app.

- **A, each server holds its own Apple key (chosen).** The hosted server has
  the owner's key. A self-hoster gets notifications only by building the iOS
  app themselves under their own Apple Developer account ($99 a year).
  *Cost:* most self-hosters, using the App Store app with their own server,
  get no notifications.
- **B, a push relay run by the owner,** with the words encrypted for the
  phone. *Cost:* the owner runs a service forever, and every self-hosted
  server depends on it.
- **C, the hosted server only.** *Cost:* a feature that self-hosting cannot
  have.
- **D, the app checks for itself** with `BGAppRefreshTask` and shows local
  notifications. *Cost:* iOS decides when the app wakes, often hours apart,
  and never after the app is swiped away.

### 3. Decided 2026-12-13: once a minute (A)

See Status. ~~When should a push be sent?~~

- **A, once a minute: one push per person per group, counting what is
  waiting (chosen).** A bank sync that shares six card purchases makes
  one push. *Cost:* up to a minute late. A summary push names fewer details.
- **B, one push per change, as soon as it commits.** `notify` would also
  call `pg_notify`, which Postgres delivers only on commit, and a listener
  would send at once. *Cost:* six card purchases buzz the phone six times. A
  listener needs a connection held open, which a pooled or serverless
  database may not allow, so the timer stays as a backstop.
- **C, a short window, like 5 minutes.** *Cost:* "Sam paid you" is 5 minutes
  late, and the summary is longer.

### 4. Decided 2026-12-13: show amounts (A)

See Status. ~~What should the push show?~~

A push is shown on the lock screen. Anyone holding or near the phone can
read it. iOS lets each person choose "Show previews: when unlocked", but
the default is "always".

- **A, the description, the total and your own share (chosen).**
  "Sam added Groceries: $120.00, your share $60.00." The person can tell
  from the lock screen whether it matters. *Cost:* amounts show on a locked
  phone. Under a split by income, the total and your share together show the
  ratio; the Ledger already shows the same people the same thing, but not a
  passer-by.
- **B, the description only.** "Sam added Groceries in Home." *Cost:* to see
  how much, the person opens the app.
- **C, only that something changed.** "1 change in Home." *Cost:* every push
  needs opening to be useful.

### 5. Decided 2026-12-13: your agent's changes reach you (A)

See Status. ~~When your own agent changes something, do you hear about it?~~

The "What my agents do" switch is gone. An agent acts as its member, and
you never hear about your own changes. So without a rule, your own agent's
work is never reported to you.

- **A, your agent's changes count as someone else's (chosen).** They go
  through the normal switches: with "New expenses" on, your agent's add
  reaches you as "Your agent added Groceries…". *Cost:* an agent logging
  receipts all day sends pushes about work you asked for. Question 3's one
  push a minute softens it.
- **B, your agent counts as you.** Other people hear "Alex's agent added…";
  you don't. *Cost:* something done for you that you did not watch is never
  reported to you. You'd see it only in Activity or the Ledger.

### 6. Decided 2026-12-13: on the phone only (B)

See Status. This went against the recommendation. ~~Where do the switches
live?~~

The ask says "in Settings". The pushes only reach the phone.

- **A, on the phone, and read-only on the web (was recommended).** The
  Notifications screen in the app sets them. Web Settings gets a short
  Notifications section that shows what is on and how many phones get them,
  and says "Change these in the Clementine app". *Cost:* two places show the
  same thing; only one changes it.
- **B, on the phone only (chosen).** *Cost:* someone looking in web Settings finds
  nothing about notifications.
- **C, both can change them.** *Cost:* a web page that turns on notifications
  for someone who has no phone registered does nothing, and must say so.
  Twice the UI to build and test.

## Later

- **Send at once** with `pg_notify` and a listener, if a minute turns out
  too slow (Question 3, B). The timer stays as a backstop.
- **A push relay** for self-hosted servers using the App Store app
  (Question 2, B). Not chosen now. It would add a second `Pusher`.
- **One phone, several groups.** Today one install signs in to one group.
  Hearing about two groups needs the app to hold several sign-ins.
- **A screen for one expense** in the app, so a tap opens it.
- **Group housekeeping kinds:** a split rule changed, someone joined or
  left. Each is a kind in `NotifyEvent`, a switch, and a `notify` call.
- **Android or browser push.** Not asked for.

## What could go wrong

- **An income leaks.** The worst failure. Guarded three ways: there is no
  income kind; `incomes.ts` cannot import the module; and an end-to-end test
  with every switch on shows nothing written. A new kind that carries an
  income amount would get past all three. Review of `NotifyEvent` is the
  last guard.
- **A forgotten `notify`.** A new path that adds or removes expenses without
  going through `createExpense` or `voidExpense`, and writes its own audit
  entry without calling `notify`, tells nobody. The match test catches it
  for the paths it runs, not for a path no test covers. This is the cost of
  Question 1.
- **A `notify` with the wrong handle.** If `notify` ran outside the change's
  transaction, a rollback would leave a push for something that never
  happened. It takes the transaction, as the Inbox's `post` does, and the
  rollback test checks it.
- **A push to someone who never joined.** A member row exists before the
  invited person accepts. They cannot have a device token, so they cannot
  have a phone registered, and the recipients check tests for it anyway.
- **Most people get nothing.** Push-only means no notifications for anyone
  without the iOS app, on a self-hosted server without Apple keys, or who
  said no to the permission prompt. Nothing tells the other members that.
- **The sender stops.** If the timer dies, nobody is told and nothing on
  screen shows it. The ops report (`ops-report.ts`) could count events older
  than an hour; that is not in this spec.
- **The Apple key expires or is revoked.** Every push fails with 403. The
  server log says so; nothing on screen does.
- **Amounts on a locked phone** (Question 4). Anyone near the phone can read
  what Sam spent and Alex's share. Under a split by income, the total and the
  share together show the ratio between partners. The escape is iOS's own
  "Show previews: when unlocked", which the app does not set for anyone.
- **A notification swiped away still counts.** iOS does not tell the app
  when a person dismisses a notification without opening the app. So the
  next push still sums up what they swiped away: "5 changes", when they
  remember seeing 2. Only opening the app starts the count again.
- **A replaced push can hide a change.** If the newest push is a summary,
  the earlier, more detailed sentence is gone from the lock screen. The
  detail is in the app.
- **Words that drift from Activity.** The push has its own sentences,
  written to match `describe()`. If Activity's wording changes, the push's
  does not follow on its own.
- **A sandbox token sent to production.** A debug build's APNs token only
  works with Apple's sandbox. The phone sends `environment` with it, and the
  server picks the APNs host from that.

## Not verified

- Nothing was run. The boards are drawings in the app's colours, not
  captures.
- The call sites were found with `grep` for `writeAudit` and the expense,
  settlement and repayment actions on 2057d40. I read the lines around each
  in `expenses.ts`, `card-payments.ts`, `balance.ts`, `owed-back.ts` and
  `transfer.ts`. A change made with raw SQL and no `writeAudit` would not
  show up, and would not be caught by the match test either.
- That `bank.ts` needs no call of its own rests on it adding expenses
  through `createExpense` (lines ~430 and ~537) and filling bills through
  `enterAmount`. I did not read every path in it.
- The agent tools are from the tool names in `mcp.ts` and `mcp-tools.ts`.
- That a device token is one group is from `api-tokens.ts` (a token stores
  one `memberId` and `householdId`).
- The APNs facts (`.p8` keys, HTTP/2, 410 for a dead token, sandbox and
  production hosts, a simulator not receiving real pushes, `apns-collapse-id` replacing a delivered notification, `removeAllDeliveredNotifications`, iOS not telling the app about a dismissed notification), `pg_notify`
  being delivered on commit, and how often iOS runs `BGAppRefreshTask` are
  from general knowledge, not checked against current documents. Whether the
  iOS app is on the App Store or TestFlight is not recorded in the repo.
