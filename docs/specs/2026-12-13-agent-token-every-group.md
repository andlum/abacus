# One agent token for every group

## Status

**Built, 2026-12-13**: see "As built" at the end. Every question is
answered.

Decisions:

- **Question 1, 2026-12-13: a token reaches every group its maker is in,
  now and later.** "Every group, always". This went against the
  recommendation (the groups ticked when the token is made, fixed after
  that). Nothing is ticked when a token is made. Joining a group gives every
  live token of that person's the new group straight away. Each group's
  activity log records when a token starts reaching it (section 5).
- **Question 4, 2026-12-13: every new token reaches all groups.** "All
  groups only". As recommended. The Settings form offers no "only this
  group" choice. Tokens made before this change keep their one group and
  work until revoked; nobody can make a new one.
- **Question 2, 2026-12-13: one permission per token.** "Given that most
  agents will only allow one MCP URL, we should enable working in all groups
  that the user is in". As recommended. A write token writes in every group
  its person is in; a read token reads in all of them.
- **2026-12-13: the agent asks when the group is unclear.** Asked for
  alongside question 2. Before adding, editing or voiding an expense, if
  nothing the person has said settles which group it belongs to, the agent
  asks them, and does not guess (sections 3 and 6).
- **Question 3, 2026-12-13: `group` takes the group id only.** "Group id
  only". As recommended. A name is refused like any unknown group, and the
  error lists each group's name and id.

## The ask

Alex is in two groups: a household with Sam, and a business, Alex Design
LLC. Each group has its own agent token, made under Settings → Agents while
working in that group. Alex's agent client connects to one MCP server. So the
agent can read and log expenses in the household or in the business, never
both, unless Alex keeps swapping tokens.

Alex wants one token that reaches every group Alex is in, with the agent
saying on every call which group it means.

## Today

- A token is a row in `mcp_token` with one `member_id` and one
  `household_id` (`src/lib/mcp-tokens.ts`). `authenticateMcpToken` joins it
  to that member through `tokenMember` (joined, not removed, invitation not
  cancelled).
- `handleMcp` (`src/lib/mcp.ts`) loads that one group, its members and its
  `today` (in the group's timezone) into `McpContext` before any tool runs.
- No tool takes a group argument (`src/lib/mcp-tools.ts`). `docs/mcp.md`
  records this as a decision.
- One person has one `member` row per group. In production they share an
  `auth_user_id` (`resolveMemberships`, `src/lib/membership.ts`). Under the
  local sign-in stand-in they share an email (`whoIsAsking`,
  `src/lib/session.ts`).
- Member ids differ between groups, and so do categories: a business has
  tax-line categories.
- Settings → Agents lists only the signed-in member's own tokens
  (`listMcpTokens`). Other members of the group never see them there; they
  see a token's creation and revocation in the activity log.

## What changes

### 1. A token belongs to a person

A new token reaches every group its maker is in, worked out on each call,
not stored. On each call the server finds the person's member rows that
`tokenMember` accepts (joined, not removed, invitation not cancelled). In
each of those groups the token acts as that person's member there.

Tokens made before this change keep one group and behave exactly as today:
same tools, same arguments, same instructions.

### 2. The agent names the group

For a token that reaches every group:

- A new read tool, `list_groups`, returns each group the token reaches right
  now: its id, name, kind (`household` or `business`), and the id of the
  member the token acts for there. It takes no arguments.
- Every other tool, reads and writes, takes `group`: a group id from
  `list_groups`, never a name (question 3).
- While the person is in **one** group, `group` may be left out. While they
  are in **more than one**, a call without it is refused with a tool error
  that lists the groups. There is no default group and no "last group used".
- A `group` the token does not reach is a tool error that lists the groups
  it does reach.
- Every result says which group it came from (`group: { id, name }`), and a
  write's result says which group it wrote to.

So someone in one group uses the token as they would today, and an agent
set up then is refused, not misdirected, once its person joins a second
group. The refusal tells it what to send.

### 3. What stops a write landing in the wrong group

Writes take effect at once; there is no confirm step to catch a slip. Six
things stand in the way:

1. With more than one group, `group` is required on every write.
2. The instructions and the write tools' descriptions tell the agent to ask
   the person which group, before writing, whenever the conversation does not
   already settle it. Picking the only group that would accept a category or
   payer is not settling it.
3. `payerId` and `accountId` are per-group ids. A payer from the household
   sent with `group` set to the business is refused, as an unknown payer is
   today.
4. Categories differ between a household and a business, so many wrong-group
   writes are refused for an unknown category.
5. The result names the group, and the instructions tell the agent to say
   which group it wrote to, along with what was written and how it was
   split.
6. Each group's activity log shows the agent's writes, as today.

A wrong-group write that passes all of these (same category slug, the agent
looked up the payer in the wrong group) counts until someone voids it. That
is the same as a wrong-amount write today.

### 4. Settings → Agents

- Making a token: the form says "This token reaches every group you are in,
  including groups you join later." Nothing to tick. Name and permission are
  as today.
- Listing: each group's Settings → Agents lists the person's own tokens that
  reach every group, marked "All your groups", and their one-group tokens
  for this group, as today. Other members still do not see them.
- Revoking: from any of the person's groups. It ends the token everywhere.

### 5. Joining and leaving a group

- **Joining** (`acceptInvitation` in `src/lib/membership.ts`, or
  `createHousehold` in `src/lib/household-setup.ts` from `/groups/new`):
  the token reaches the new group on its next call. In the same transaction,
  the new group's activity log gets one `mcp_token.reaches` entry per live
  token of the person's that reaches every group: "Alex has an agent token
  that can read and write here." So Sam learns of it when Alex joins, not
  after the agent's first write.
- **Leaving** (removed, or the invitation cancelled): the token stops
  reaching that group on its next call and keeps the rest.
- **No group left:** the same 401 as a revoked token. If the person is later
  invited back and accepts, the token works again, because it was never
  revoked.

### 6. The instructions

Built per token. A token that reaches every group says: "This token reaches
every group its person is in and acts for their member in each. Call
list_groups first, and pass group on every call when there is more than one.
Before add_expense, edit_expense or void_expense, if what the person has
said does not make clear which group the expense belongs to, ask them; never
guess. When reading and the group is unclear, you may read each group and
say which results came from which. Say which group you read from or wrote
to." A one-group token keeps today's text.

`add_expense`, `edit_expense` and `void_expense` carry the same rule in
their own descriptions, since some clients show the agent tool descriptions
and not the server's instructions. While the person is in one group the rule
does not apply: there is only one group the expense can belong to.

## Data

Two columns on `mcp_token`:

| Column | Meaning |
| --- | --- |
| `reach` | `group` (tokens made before this change: the one group in `household_id`; no new ones are made) or `all` (every token made from now on) |
| `auth_user_id` | for `all`: the person, copied from the maker's member row. Null under the stand-in |

- The migration sets `reach` to `group` on every existing token. It changes
  no balance and no expense.
- `member_id` and `household_id` stay, meaning "made by this member, in this
  group" for an `all` token. They decide who made it, not what it reaches.
- Finding the person's groups: by `auth_user_id` in production, and under the
  stand-in by the maker's email, the same rule `whoIsAsking` uses. One
  helper does both, so the stand-in tests the real path.
- Seeing and revoking an `all` token: allowed from any member row of the same
  person.
- The limit of 10 live tokens counts against the member who made it, as
  today.

## Server

- `authenticateMcpToken` returns the token and, for an `all` token, every
  member row of the person's that `tokenMember` accepts. None → null → 401.
- `McpContext` changes from one group to a list: for each group, its member,
  `household` row, members and `today` in that group's timezone. Each tool
  first resolves `group` to one entry and then runs as it does today against
  that entry.
- Reads still post due recurring costs first, for the group asked about only.
- The resend check in `add_expense` (same token, same fields, last 2
  minutes) already matches on group (`expense.household_id` in
  `src/lib/expenses.ts`), so it needs no change.
- The rate limit stays at 60 calls a minute per token, across all its groups.

## Audit

- Making or revoking an `all` token writes one entry in each group the
  person is in at that moment. Joining a group later writes
  `mcp_token.reaches` there (section 5).
- No entry names another group. Sam's log says Alex has a token that can
  write in the household, never which other groups it reaches, since Sam may
  not belong to them.
- Writes are recorded as today: in the group written to, with
  `actor_token_id`.

## API, phone, agent

`/api/v1` and the iOS app do not change: device tokens (`abk_`) stay one
group each, and agent tokens are made only in the web app. `docs/mcp.md`
gets a section for tokens that reach every group, and its decision "No tool
takes a group argument" is changed to say it holds for one-group tokens.

## Tests

Written first, against PGlite (`createTestDb()`):

- A one-group token made before the migration still lists the same tools,
  with no `group` argument, and reads and writes as before.
- An `all` token for someone in one group: `group` may be left out, and
  calls work as today.
- The same token after its person accepts a second invitation: a call
  without `group` is refused with both groups listed. `list_groups` lists
  both. The new group's activity log has `mcp_token.reaches`, and the entry
  names no other group.
- For an `all` token whose person is in two groups, the server instructions
  and the descriptions of `add_expense`, `edit_expense` and `void_expense`
  say to ask which group when it is unclear. In one group, they do not.
- `group` sent as a group's name, even the exact name of one of the person's
  groups, is refused with their groups' names and ids.
- `group` naming a group the person is not in is a tool error that lists
  their groups.
- A household payer id sent with the business group is refused, and nothing
  is written.
- `list_expenses` for each group returns only that group's expenses. `today`
  follows each group's timezone (one group in `America/New_York`, the other
  in `Europe/London`, around midnight).
- Removed from one group: the token keeps the other. Removed from both: 401.
  Invited back and accepted: it works again.
- Under the stand-in (no `auth_user_id`), an `all` token finds the person's
  groups by email.
- Revoking from either group ends it in both. Both groups' logs show it.
- `add_expense` sent twice with the same fields to two different groups adds
  two expenses. Sent twice to the same group within 2 minutes, it adds one.

## What could go wrong

- **A leaked token reaches every group, including future ones.** A write
  token can add, edit and void in all of them, and in any group its person
  joins before someone notices. Revoking takes effect on the next call, and
  each write's audit entry names the token, so its writes can be found in
  every group.
- **A group gains an agent nobody there chose.** When Alex joins a group,
  Alex's existing token can write there at once. The `mcp_token.reaches`
  entry is the only notice the other members get.
- **A wrong-group write.** See section 3. It counts until voided.
- **An agent that does not ask.** "Ask which group" is an instruction, and
  the server cannot tell whether the agent asked. An agent that guesses
  still has to name a real group, and the per-group payer and category
  checks still apply.
- **A token comes back.** A token whose person left every group stops
  working, and starts again if they rejoin. Revoke a token to end it for
  good.
- **Old agents.** An agent set up with a one-group token sees no change.

## As built

Built as written above, except where this section says otherwise.

- **Removing a member revokes only their one-group tokens.** Before, removal
  revoked every agent token the removed member row had made. A token that
  reaches every group belongs to the person, so removal now leaves it alone:
  it stops reaching that group (the row no longer counts as joined) and keeps
  the rest, as section 5 says. `removeMember` and `cancelInvite` share this
  rule (`revokeTokens`, `src/lib/membership.ts`).
- **Under the stand-in, a row an account has taken up is not the person.**
  Finding groups by email looks only at member rows with no `auth_user_id`,
  so a token made under the stand-in never reaches a row a real account
  linked with the same address.
- **Settings shows a "Reaches" column**: "All your groups" or "This group
  only". Revoking an `all` token asks "It stops working at once, in all your
  groups."
- **Activity reads** "Made an agent token for all their groups that can …"
  when one is made, and "Has an agent token that can … here" for
  `mcp_token.reaches`. The made and revoked entries are written by the
  person's member row in each group, with `detail.reach` `all` on the made
  entry.
- **The migration** (`0032_agent_token_every_group`) adds `reach` with
  `group` on every existing row and no default after, and `auth_user_id` with
  an index. It writes no audit entries: it records what every existing token
  already does, and changes no balance or expense.
- **Error wording.** A call without `group` while there are several groups:
  "this token reaches more than one group; say which in group, as one of
  these ids: Test household (group "…"), Alex Design LLC (group "…")". An
  unknown group or a name: "group must be the id of one of this token's
  groups, not a name: …", with the same list.
- **A group founded at `/groups/new` under the local stand-in is not
  reached.** `createHousehold` leaves the founder's row without `linked_at`
  there, so it does not count as joined, for this token as for a one-group
  token made in it. Settings in that group still lists and revokes the
  person's tokens. The real sign-in links the founder, so this is only the
  stand-in.

