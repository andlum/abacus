# Notifications: push to the phone, each person chooses what

## Status

**Open, 2026-12-13.** Five questions wait for the owner. Nothing is built.

Decisions:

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
  allows Clementine's notifications. This is what sections 1 and 3 already
  say. How the push gets to the phone is Question 2, decided above.
- **2026-12-13: no "What my agents do" switch.** "I don't think we need a
  notification for 'what my agents do'." An agent can only add, edit and
  void expenses (`add_expense`, `edit_expense`, `void_expense` in
  `mcp.ts`), so the other switches already cover everything it does. Whether
  your own agent's changes reach you is still open (Question 5).

Decided by the owner while the Inbox was specced
(`docs/specs/2026-12-13-inbox.md`):

- **Notifications are not the Inbox.** The Inbox holds only things someone
  has to act on. A notification only says that something happened. The two
  share no table, no code and no button.
- **Each person chooses for themselves, in Settings.** "Controlled for each
  individual in settings."
- **Off until a person turns it on.** A new charge is announced only to
  "people who turned it on".
- **A recurring cost on the default split is a new charge like any other.**
  Its only signal is the new-expense notification, for the people who chose
  it.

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
>
> "I don't think we should send emails. These should only be push
> notifications on the mobile app."

## Today

Nothing tells anyone that something changed. To know that Sam added a
charge, Alex opens the app and reads Activity or the Ledger.

What exists that this builds on:

| Piece | Where | What it gives us |
| --- | --- | --- |
| The audit log | `src/lib/audit.ts`, table `audit_log` | Every change writes one entry in the same transaction (`writeAudit`). `AUDIT_ACTIONS` is the closed list of 81 actions. |
| Activity | `src/lib/activity.ts` | `describe()` turns an entry into a sentence ("Sam's agent added Groceries"). `PRIVATE_TO_ACTOR` and `OWNER_ONLY` say which entries other people must not see. |
| The daily job | `src/lib/daily-job.ts`, started in `src/instrumentation.ts` | A timer inside the server (first run after 10 s, then hourly). |
| Device tokens | `src/lib/api-tokens.ts`, Settings → Agents → Devices | The phone signs in with a server address and an `abk_` token. A token belongs to one member row, so **one phone sign-in is one group**. |
| Sealed secrets | `src/lib/secret-box.ts`, `ABACUS_ENCRYPTION_KEY` | How bank access tokens are stored. |
| The phone | `apps/ios`, bundle id `app.abacus.ios` | Two tabs, Balance and Expenses. It has no push code, no push entitlement, no notification permission, and no development team set in the project. |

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

Four switches, all off to start. Each person sets them once per group,
because a person has one member row in each group they are in.

| Switch | What it covers | Who can hear it |
| --- | --- | --- |
| **New expenses** | A new expense from any source: typed in, a recurring cost posting, a card purchase the sync shared, a card payment shared, an agent's add. Also a waiting bill getting its amount and a failed split being fixed, because that is when the charge starts to count. | Everyone in the group |
| **Edits** | An expense saved with changes (an edit writes a new version, so a save that changes nothing sends nothing). | Everyone in the group |
| **Removed expenses** | A void. | Everyone in the group |
| **Payments to or from me** | A payment recorded, edited or undone where you are the payer or the payee, and a business repaying you. | Only the two people in it |

An agent's change answers to the same switch as a person's, and the
notification says "Sam's agent added…".

**Who never gets a notification:**

- The person who made the change in the app. Whether a change made by your
  own agent counts as yours is Question 5.
- Anyone who has not joined the group: an invited email with no accepted
  invitation (`auth_user_id` is null, or `invite_cancelled_at` is set).
- Anyone removed from the group.
- Anyone with no phone registered for that group. There is no other way to
  reach them.

**What is never a notification:**

- **Incomes.** No `income.*` action, ever (hard rule).
- **What another member must not see.** Every action in `PRIVATE_TO_ACTOR`
  and `OWNER_ONLY` in `activity.ts`.
- **Inbox tasks.** `expense.needs_amount` and `bank_connection.needs_relink`
  are Inbox tasks. Telling someone about them twice is the creep the Inbox
  spec warns about.
- **Group housekeeping**, for now: people, rules, categories, accounts,
  tokens. See "Later".
- **The old proposal actions** (`change_set.*`, `expense.proposed`,
  `expense.*_rejected`, and the rest). Nothing writes them now.

### 2. Where events come from: the audit log

Every change already writes an audit entry in its own transaction. So
notifications read the log; no feature calls anything new (Question 1).

A sweep runs every minute inside the server, next to the daily job:

1. Read audit entries from the last 24 hours that it has not handled yet.
2. Skip every action that is not on the notifications list (most of them).
3. For each one left, work out who could hear it (the table above), drop the
   people whose switch is off or who have no phone for that group, and queue
   one row per person.
4. Mark the entry handled, whether or not anyone was queued.
5. Send what is queued (section 4).

Why "not handled yet" and not "everything after the last id": an audit id is
handed out when the row is inserted, but the row is only visible when its
transaction commits. A long transaction, like a CSV import, can commit after
a later id has already been read. A plain "after the last id" cursor would
skip it for good. Keeping a handled mark per entry, and looking back 24
hours, cannot skip one.

### 3. The phone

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
  "Only you see these. They are for Home." Where else the switches appear is
  Question 6.
- **Opening the right place on a tap.** A notification about an expense
  opens the Expenses tab. A payment opens Balance. The app has no screen for
  one expense yet, so the tap does not go further.

A phone signed in to Home gets notifications for Home only. To hear about a
second group, a person signs that phone in to it, which the app does not
support today (one server address and one token per install). That is in
"Later".

### 4. Sending the push

**One push per person per group per sweep** (Question 3). The sweep runs
every minute. If one change is queued for Alex in Home, Alex gets its
sentence. If several are queued, Alex gets one push that counts them.

One change:

> **Clementine** · Home
> Sam added Groceries: $120.00, your share $60.00

Several:

> **Clementine** · Home
> 4 changes: Electricity, Hardware store, Groceries, and Sam paid you $200.00

Rules for the words:

- Sentences come from `describe()` in `activity.ts`, so the push and the
  Activity page say the same thing. Amounts are formatted with
  `@abacus/core/money`.
- **What the push shows** is Question 4. A push is read on the lock screen,
  where anyone holding the phone can see it.
- **A CSV import is one line**: "Sam imported 40 expenses", from
  `import.applied`. Its per-row `expense.posted` entries are skipped.
- Every push carries the group's id as its `thread-id`, so iOS stacks a
  group's notifications together.

**How the push reaches Apple** (Question 2): the server sends HTTP/2
requests to APNs itself, with a JWT signed by its own `.p8` key, and
`APNS_TOPIC` (the app's bundle id, `app.abacus.ios` on the hosted server) as
the topic. The key is read once at start and never logged. If
APNs answers that a device token is no longer valid (status 410), the device
row is marked gone and nothing is sent to it again.

### 5. Turning it off

- In the app, on the Notifications screen.
- In iOS Settings → Clementine → Notifications. The server cannot see this.
  It keeps sending; iOS drops them.
- Signing out of the app removes the phone's registration.
- Revoking the phone's device token in Settings → Agents → Devices removes
  its registration in the same transaction.

### 6. The module

Notifications are one folder that the rest of the app reaches only through
its front file, as the Inbox is:

```
apps/web/src/lib/notifications/
  index.ts          ← the only file other code imports
  events.ts         every audit action, and which switch it answers to, or "never"
  recipients.ts     who could hear an entry: joined, not removed, not the actor, has a phone
  prefs.ts          the preference rows
  devices.ts        registered phones
  sweep.ts          reads the log, queues rows, marks entries handled
  send.ts           gathers a person's rows into one push
  apns.ts           the words of the push, and the call to Apple
  notifications.test.ts
apps/web/src/app/api/v1/notifications/preferences/route.ts
apps/web/src/app/api/v1/push-devices/route.ts
```

The whole public API:

```ts
// apps/web/src/lib/notifications/index.ts

export type Switch = "new_expense" | "expense_edited" | "expense_removed" | "payment";
export type Preferences = { on: Record<Switch, boolean>; phones: number };

// The phone's routes (and a web page, if Question 6 goes that way).
preferences(db, me): Promise<Preferences>
savePreferences(db, me, next): Promise<void>        // writes nothing if nothing changed

// The phone's routes. `via` is the device token the phone signed in with.
registerPhone(db, me, via, apnsToken): Promise<void>
forgetPhone(db, me, via): Promise<void>             // also called when the device token is revoked

// instrumentation.ts, every minute.
runSweep(db, now, deps: { push: Pusher }): Promise<SweepSummary>
```

Five functions. Features call none of them, except that revoking a device
token calls `forgetPhone` inside its transaction. A feature that changes
something already writes an audit entry; that is how notifications hear of
it.

**Every audit action has an answer.** `events.ts` maps each of the 81
`AUDIT_ACTIONS` to a switch or to `"never"`. A test fails when an action is
missing, the same way `activity.test.ts` fails when an action has no
sentence. So adding an audit action forces a decision about notifications in
the same change.

**Keeping the boundary:** a test in `notifications.test.ts` reads every file
under `src` and fails if one outside `lib/notifications` and the two route
folders above imports anything but `lib/notifications/index`. The repo has no
linter, so a test is the enforcement.

**A stand-in for Apple.** `Pusher` is a function, like `Mailer` in
`mail.ts`. Tests and `pnpm check:live` use one that keeps what it was given,
the way `testing/fake-plaid.ts` stands in for Plaid. Tests never call Apple.

### 7. Running the sweep

`src/instrumentation.ts` starts a second timer with the existing
`scheduleDailyJob` helper: first run after 10 s, then every 60 s. It starts
only when the server can push (Question 2), and `ABACUS_NOTIFICATIONS=0`
turns it off, like `ABACUS_DAILY_JOB=0`. Two servers running the sweep at
once is safe: the handled mark and the queue rows are unique, and a row is
claimed `FOR UPDATE SKIP LOCKED` before it is sent.

Pages and API routes do not run the sweep. A server that sleeps when idle
sends its pushes when it wakes.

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
  gone_at         timestamptz null   set on sign-out, token revoked, or APNs 410
  unique (api_token_id) where gone_at is null

notification_handled              which audit entries the sweep has read
  audit_id        bigint primary key
  handled_at      timestamptz

notification_queue                one row per person per entry
  id              uuid
  household_id    uuid
  member_id       uuid
  audit_id        bigint
  switch          text
  queued_at       timestamptz
  sent_at         timestamptz null
  failed_at       timestamptz null
  attempts        integer
  last_error      text null
  unique (audit_id, member_id)
```

- **Preferences follow the history rule.** A save writes a new row whose
  `supersedes_id` points at the old one, and an audit entry
  `notification.preferences_changed`. That action goes in `AUDIT_ACTIONS`,
  gets a sentence in `activity.ts`, and goes in `PRIVATE_TO_ACTOR`. A member
  with no row has every switch off.
- **A phone is registered once per sign-in.** A new APNs token for the same
  sign-in marks the old row gone and adds a new one. Registering and
  forgetting a phone write audit entries `push_device.registered` and
  `push_device.removed`, also private to the actor.
- **The APNs token is sealed**, like bank access tokens, and never logged.
  It is not a password, but it lets anyone holding the server's Apple key
  reach that phone.
- **The queue is a queue, not history.** `sent_at`, `failed_at` and
  `attempts` change in place, as `bank_connection.status` does. Sending
  writes no audit entry.
- **Retries:** a failed send is tried again on the next three sweeps, then
  marked failed, and the server log says why. It is never sent twice once
  `sent_at` is set.
- **Clearing old rows:** handled marks and sent queue rows older than 30
  days are deleted by the daily job. They hold ids only.
- **Deploy:** the migration marks every audit entry that exists as handled,
  so turning the feature on does not send a day of old changes. No row data
  changes, so no `db:counts` step. The hosted server needs `APNS_KEY`,
  `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_TOPIC` set. `.env.selfhost.example`
  lists them, blank, and `docs/self-hosting.md` gets a short section: what
  they are, that they need your own Apple Developer account and your own
  build of the app, and that without them notifications are off.

## API, phone, agent

- `GET` and `PUT /api/v1/notifications/preferences`: the four switches and
  how many phones are registered for this member.
- `POST /api/v1/push-devices` with `{ apnsToken, environment }` registers the
  phone signed in with this device token. `DELETE /api/v1/push-devices`
  forgets it.
- Each goes in `openapi.ts` and `Models.swift` in the same change.
- **Agents get no tool.** MCP tokens cannot call `/api/v1`, and an agent
  should not change what a person is told.

## Tests

Written first, against PGlite:

- **Every action has an answer:** each of `AUDIT_ACTIONS` is in `events.ts`.
- **Incomes never notify:** every `income.*` action maps to `never`. Then an
  end-to-end run: with every switch on and a phone registered for Alex and
  Sam, Sam records, changes and removes an income and changes its share
  mode; the stand-in pusher gets nothing.
- **Private entries never notify:** each action in `PRIVATE_TO_ACTOR` and
  `OWNER_ONLY` maps to `never`.
- Each switch: doing the thing sends exactly one push to a member with the
  switch on and a phone, and none with it off, or with no phone.
- A recurring cost posting on the default split pushes to Alex and Sam if
  they turned on new expenses, and adds nothing to the Inbox.
- The actor hears nothing about their own change.
- An agent's change answers to the same switch and says "Sam's agent".
- A payment from Sam to Alex, recorded by Sam, reaches Alex and nobody else
  in a three-person group.
- An invited person who has not accepted, and a removed member, get
  nothing.
- **The long transaction:** an entry inserted with a lower id and committed
  after the sweep has read a higher one is still sent on the next sweep.
- Running the sweep twice sends nothing twice.
- Three changes in one sweep make one push that counts them.
- An import of 40 rows makes one line.
- An APNs 410 marks the phone gone. Revoking the device token marks it gone
  in the same transaction. Signing out does too.
- A save that changes nothing writes no preference row and no audit entry.
- The boundary test from section 6.
- `openapi.test.ts` covers the three new routes.
- There is no Playwright story: the web app does not change unless Question
  6 adds a page. The phone's side is checked by hand on a real device, since
  a simulator cannot get a push from APNs.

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
  covered by the "every action has an answer" test. *Cost:* notifications
  depend on what audit entries say. If an entry is missing a field the push
  needs, the fix is in that entry. The sweep has to handle late commits
  (section 2). A push goes out up to a minute after the change.
- **B, features call `notify(tx, event)`**, the way they call the Inbox's
  `post`. *Cost:* a new call in each of the seven files, and in every future
  one. Forgetting it fails silently: nobody is told, and no test notices
  unless someone wrote one for that path.

### 2. Decided 2026-12-13: each server holds its own Apple key (A)

See Status. ~~How does a self-hosted server push to the app?~~

This is the biggest cost of push-only. Apple lets a server push to an app
only with a `.p8` key from the Apple Developer team that publishes that
app. Whoever publishes Clementine on the App Store holds that key. A
self-hosted server does not.

- **A, each server holds its own Apple key (recommended for stage 1).** Three
  new settings: `APNS_KEY` (the `.p8`, sealed or as a file), `APNS_KEY_ID`,
  `APNS_TEAM_ID`. The hosted server has the owner's key, so everyone on it
  gets notifications. A self-hoster gets them only by building the iOS app
  themselves, under their own Apple Developer account ($99 a year), with
  their own bundle id (`APNS_TOPIC`). Without the keys, the server pushes
  nothing and the app's Notifications screen says "This server can't send
  notifications". This is how bank connections work today: hidden without
  Plaid keys. *Cost:* most self-hosters, using the App Store app with their
  own server, get no notifications at all.
- **B, a push relay run by the owner.** Self-hosted servers send each push to
  a small service the owner runs, which holds the Apple key and forwards it.
  To keep the relay from reading anything, the phone makes a key pair when it
  registers and gives its server the public half. The server encrypts the
  words; the relay sees only the device token and an encrypted blob; a
  Notification Service Extension in the app decrypts it before it is shown.
  Mastodon and Home Assistant apps work this way. *Cost:* the owner runs a
  service forever, with its uptime and abuse limits. Every self-hosted
  server depends on it. The relay still sees which phones get pushes, and
  when. Building it is about as much work as the rest of this spec.
- **C, the hosted server only.** No `APNS_*` settings documented for
  self-hosters; notifications are a hosted feature. *Cost:* a feature that
  self-hosting cannot have, in an app whose pitch includes self-hosting.

- **D, the app checks for itself, with no Apple key.** Nothing is pushed
  from outside. iOS wakes the app in the background now and then
  (`BGAppRefreshTask`). The app asks its server what is queued for it
  (`GET /api/v1/notifications/pending`) and shows each one as a local
  notification. The queue and the sweep stay the same; only the last step
  changes. It works on every self-hosted server with no setup. *Cost:* iOS,
  not the app, decides when it wakes. That is often hours apart and depends
  on how much the person uses the app. It stops entirely if they swipe the
  app away in the app switcher, until they open it again. "Sam paid you" may
  arrive in the evening, or not until the app is opened.

A now and B later are compatible: B adds a second `Pusher`. D can sit beside
A as the fallback for a server with no Apple key.

### 3. When should a push be sent?

- **A, once per sweep: one push per person per group, counting what is
  queued (recommended).** A bank sync that shares six card purchases makes
  one push. *Cost:* up to a minute late. A summary push names fewer details.
- **B, one push per change, right away.** iOS stacks them by group. *Cost:*
  six card purchases buzz the phone six times. People turn it off.
- **C, a short window, like 5 minutes.** *Cost:* "Sam paid you" is 5 minutes
  late, and the summary is longer.

### 4. What should the push show?

A push is shown on the lock screen. Anyone holding or near the phone can
read it. iOS lets each person choose "Show previews: when unlocked", but
the default is "always".

- **A, the description, the total and your own share (recommended).**
  "Sam added Groceries: $120.00, your share $60.00." The person can tell
  from the lock screen whether it matters. *Cost:* amounts show on a locked
  phone. Under a split by income, the total and your share together show the
  ratio; the Ledger already shows the same people the same thing, but not a
  passer-by.
- **B, the description only.** "Sam added Groceries in Home." *Cost:* to see
  how much, the person opens the app.
- **C, only that something changed.** "1 change in Home." *Cost:* every push
  needs opening to be useful.

### 5. When your own agent changes something, do you hear about it?

The "What my agents do" switch is gone. An agent acts as its member, and
you never hear about your own changes. So without a rule, your own agent's
work is never reported to you.

- **A, your agent's changes count as someone else's (recommended).** They go
  through the normal switches: with "New expenses" on, your agent's add
  reaches you as "Your agent added Groceries…". *Cost:* an agent logging
  receipts all day sends pushes about work you asked for. Question 3's one
  push per sweep softens it.
- **B, your agent counts as you.** Other people hear "Alex's agent added…";
  you don't. *Cost:* something done for you that you did not watch is never
  reported to you. You'd see it only in Activity or the Ledger.

### 6. Where do the switches live?

The ask says "in Settings". The pushes only reach the phone.

- **A, on the phone, and read-only on the web (recommended).** The
  Notifications screen in the app sets them. Web Settings gets a short
  Notifications section that shows what is on and how many phones get them,
  and says "Change these in the Clementine app". *Cost:* two places show the
  same thing; only one changes it.
- **B, on the phone only.** *Cost:* someone looking in web Settings finds
  nothing about notifications.
- **C, both can change them.** *Cost:* a web page that turns on notifications
  for someone who has no phone registered does nothing, and must say so.
  Twice the UI to build and test.

## Later

- **A push relay** for self-hosted servers using the App Store app
  (Question 2, B). Not chosen now. It would add a second `Pusher`.
- **One phone, several groups.** Today one install signs in to one group.
  Hearing about two groups needs the app to hold several sign-ins.
- **A screen for one expense** in the app, so a tap opens it.
- **Group housekeeping switches:** a split rule changed, someone joined or
  left. Each is a row in `events.ts` and a switch.
- **Android or browser push.** Not asked for.

## What could go wrong

- **An income leaks.** The worst failure. Guarded three ways: `income.*`
  maps to `never` with a test; an end-to-end test with every switch on
  shows nothing sent; and the words come from `describe()`, which never
  shows an income amount. A new action mapped to a switch by mistake would
  get past the first two. Review of `events.ts` is the last guard.
- **A push to someone who never joined.** A member row exists before the
  invited person accepts. They cannot have a device token, so they cannot
  have a phone registered, and the recipients check tests for it anyway.
- **Most people get nothing.** Push-only means no notifications for anyone
  without the iOS app, on a self-hosted server without Apple keys, or who
  said no to the permission prompt. Nothing tells the other members that.
- **The sweep stops.** If the timer dies, nobody is told and nothing on
  screen shows it. The ops report (`ops-report.ts`) could count queue rows
  older than an hour; that is not in this spec.
- **The Apple key expires or is revoked.** Every push fails with 403. The
  server log says so; nothing on screen does.
- **Amounts on a locked phone.** Question 4.
- **An audit entry changes shape.** Notifications read entries written for
  Activity. Renaming a `detail` field breaks a push's words. The per-switch
  tests catch it for the events they cover.
- **A sandbox token sent to production.** A debug build's APNs token only
  works with Apple's sandbox. The phone sends `environment` with it, and the
  server picks the APNs host from that.

## Not verified

- Nothing was run. The boards are drawings in the app's colours, not
  captures.
- The audit entries listed under "Today" were read from `expenses.ts`
  (lines ~270–300 and ~390–400, the void at ~686) and `activity.ts` on
  2057d40. I did not read every caller in `bank.ts`, `card-payments.ts` and
  `owed-back.ts`.
- The count of 81 actions is from `AUDIT_ACTIONS` on 2057d40.
- The agent tools are from the tool names in `mcp.ts` and `mcp-tools.ts`.
- That a device token is one group is from `api-tokens.ts` (a token stores
  one `memberId` and `householdId`).
- The APNs facts (`.p8` keys, HTTP/2, 410 for a dead token, sandbox and
  production hosts, a simulator not receiving real pushes), the relay
  pattern, and how often iOS runs `BGAppRefreshTask` are from general
  knowledge, not checked against Apple's current
  documents. Whether the iOS app is on the App Store or TestFlight is not
  recorded in the repo.
- That `audit_log.at` is the transaction's start time, which matters for the
  late-commit case, follows from `defaultNow()` and Postgres's `now()`. Not
  tested.
