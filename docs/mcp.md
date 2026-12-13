# MCP server

`/api/mcp` lets an agent (Claude Code, a custom script) read a group's
expenses and balance, and, with a write token, add, edit and void expenses
for its member. Someone can type an expense into the app or just tell their
agent about it. Tokens are made and revoked under Settings → Agents
(`src/lib/mcp-tokens.ts`); the server is `src/lib/mcp.ts`, its tools
`src/lib/mcp-tools.ts`.

An agent's write takes effect at once, like the same change made in the web
app: there is no proposal or confirm step. Activity and the expense's page
say it came through the agent ("Alex's agent added this expense").

Agents could once propose expenses, corrections and voids for a person to
confirm. That was removed. Expenses left from then stay in the table as
`proposed` (never confirmed) or `rejected`; they never count in a balance, a
month, an export or the attention lists, and no tool shows them. The tables
`proposal_request` and `expense_change` are kept for the audit log, which
points at them, and nothing writes to them.

## How a token is scoped

A person in two groups has two `member` rows, one per group. An agent token
belongs to the person: it reaches every group they are in, now and later, and
in each it acts for their member there. (Spec:
`docs/specs/2026-12-13-agent-token-every-group.md`.)

1. In Settings → Agents, in any of their groups, Alex makes an agent token
   named "Bookkeeping agent". The form says it reaches every group Alex is
   in, including groups Alex joins later; there is nothing to tick but the
   permission.
2. The token (`abm_` followed by 43 characters) is shown once. Only its
   SHA-256 is stored, as with `api_token`.
3. The agent connects to `/api/mcp` with `Authorization: Bearer abm_...`.
4. On every call the server works out which groups the token reaches (see
   below), and the agent says which one it means with `group`.

Agent tokens are their own table, `mcp_token`, not rows in `api_token`. An
`api_token` acts with its member's full rights, and an `abk_` token is never
accepted at `/api/mcp`, nor an `abm_` token at `/api/v1`.

| Column | Meaning |
| --- | --- |
| `id` | uuid |
| `member_id` | the member who made it (for a one-group token, also the member it acts for) |
| `household_id` | that member's group: where it was made, not what it reaches |
| `name` | what the person called it |
| `permission` | `read` (the default) or `write`, chosen when the token is made: the box "Can add, change and remove expenses". One permission for every group it reaches. A `propose` token made before agents lost their proposals still works, and only reads. |
| `reach` | `all`: every group its person is in (every token made now). `group`: the one group in `household_id` (tokens made before; none are made any more). |
| `auth_user_id` | for an `all` token, the person: copied from the maker's member row. Null under the local sign-in stand-in. |
| `token_hash` | SHA-256 of the token, unique |
| `created_at` | |
| `last_used_at` | shown in Settings |
| `revoked_at` | a revoked token is kept, marked |

### A token that reaches every group

- **Which groups.** On each call, the person's member rows that count as
  joined (an account linked or `linked_at` set, not removed, invitation not
  cancelled). The person is found by `auth_user_id`, or, under the local
  sign-in stand-in where nobody has an account, by the maker's email, as
  `whoIsAsking` does (`src/lib/session.ts`); a row an account has taken up is
  never the stand-in's. In no group at all, the token gets the same 401 as a
  revoked one, and works again if the person rejoins: only revoking ends it
  for good.
- **`list_groups`** returns each group the token reaches right now: `id`,
  `name`, `kind` and `memberId`, the member it acts for there.
- **`group`.** Every other tool takes `group`, a group id from `list_groups`,
  never a name. While the person is in one group it may be left out; once they
  are in more than one, a call without it is refused with a tool error listing
  each group's name and id. A group the token does not reach, or a name, is
  refused the same way. There is no default and no "last group used".
- **Results name the group**: `group: { id, name }` (in `get_context`, also
  its kind and timezone). `today` is worked out in each group's own timezone.
- **Asking.** While there is more than one group, the server's instructions
  and the descriptions of `add_expense`, `edit_expense` and `void_expense`
  tell the agent to ask the person which group whenever what they said does
  not settle it, and never to guess. The server cannot tell whether it asked;
  member ids, account ids and categories still belong to one group, so many
  wrong-group writes are refused as unknown.
- **Settings.** Each of the person's groups lists their `all` tokens, marked
  "All your groups", next to any one-group tokens made there. Revoking from
  any group ends the token everywhere. Other members never see the token in
  Settings.
- **Activity.** Making or revoking the token writes an entry in each group the
  person is in at that moment. Joining a group (`acceptInvitation`, or
  `createHousehold` from `/groups/new`) writes `mcp_token.reaches` there, one
  per live token: "Alex has an agent token that can read here". No entry names
  another group. Being removed from a group does not revoke the token: it stops
  reaching that group and keeps the rest.

### A one-group token

A token made before tokens reached every group still reaches its one group
and acts for its one member, exactly as before: the same tools, the same
arguments, the same instructions. For these tokens, no tool takes a group
argument, and there is no `list_groups`. Removing that member revokes it.

## Tools

| Tool | Returns |
| --- | --- |
| `list_groups` | Only for a token that reaches every group: each group it reaches, with its id, name, kind and the member it acts for there. |
| `get_context` | The group's name and kind, the member the token acts for, the members, the categories, the accounts costs are paid from (with each one's kind in a business, and whether it is archived) and the active split rules. Agents call this first, so a token pasted into the wrong agent is noticed at once. |
| `list_expenses` | Expenses in a month or a date range, with their shares and the account each was paid from (`account`: name and kind, or null). |
| `get_balance` | Who owes whom. In a business group, a cost paid from a personal account is left out of that and appears in `owedBack` instead: what the business owes each member for costs they paid on a personal account, less what it has repaid them, and how many expenses (and what total) have no account and so are not counted. |
| `list_attention` | Expenses that are unassigned or need an amount. |
| `list_inbox` | What needs the token's member to act, oldest first: bills waiting for an amount, expenses whose split failed, a bank login to sign in to again. Each has a title, a detail and one link to the way out. Agents cannot post or clear tasks. |
| `preview_split` | The shares for an amount, date and category. The server computes them; the agent never does. Saves nothing. |

These are marked `readOnlyHint`. Reading expenses, the balance or the
attention list first posts the recurring costs that have fallen due, as
opening the app does.

A write token also gets these. A read token is not shown them, and calling
one anyway is refused.

| Tool | Takes | Does |
| --- | --- | --- |
| `add_expense` | `description`, `totalCents`, `category`, `payerId`, and optionally `date` (today if left out) and `accountId` | Adds a posted expense, split by the group's rules as the web does. If the same token added one with the same date, amount, description, category and payer in the last 2 minutes, it adds nothing and returns that one with `alreadyAdded: true`. |
| `edit_expense` | `expenseId` and any of `description`, `totalCents`, `category`, `payerId`, `date`, `accountId` (null clears it) | Replaces the expense with a new one that supersedes it, keeping the fields not given and its chosen split rule. A bill waiting for its amount is refused: that is entered in the app. |
| `void_expense` | `expenseId` | Voids the expense. Unlike an edit, this works on a bill waiting for its amount, as in the web app. |

They call the same `src/lib/expenses.ts` functions as the web, so they get the
same refusals (a future date, an unknown category or payer, an expense
already void), returned as a tool error the agent can read. The agent never
sends shares; the server computes them and returns them. An expense an agent
adds or edits has `source` `agent`; its audit entry has `actor_kind` `member`
and the token in `actor_token_id`. The tool descriptions tell the agent to
say what it wrote and how it was split, to use `preview_split` for "what
would this cost me", and to ask rather than guess a category or a payer.

### Not offered

Settlements, incomes, split rules, inviting members and tokens. Incomes are
not readable either: the agent sees shares, not what anyone earns.

## A resent call

An agent whose call timed out after the expense was saved may send it again.
`add_expense` therefore looks, in the same transaction, for a live expense
this token added in the last 2 minutes with the same date, amount,
description, category and payer (found through the audit entries carrying the
token's id). If there is one, it returns that expense marked `alreadyAdded`
instead of adding a second. A real second identical purchase needs a
different description or a 2-minute wait; the tool description says so. Two
copies of one call arriving at the same instant could still both be added.

## Limits

Streamable HTTP without sessions, through the official SDK
(`@modelcontextprotocol/server`): the 2026-07-28 revision and 2025-era
clients, each POST answered in JSON. 60 calls a minute per token, counted in
each server process's memory; over that is a 429. One message per POST: a
JSON-RPC batch is refused with a 400, and a body over 1 MB with a 413. At most
10 live tokens per member who made them. The limit of 60 calls is across all
the groups a token reaches.

## Decisions taken

| Question | Choice | What it costs |
| --- | --- | --- |
| How does an agent sign in? | A pasted token. | Works with Claude Code and custom agents. Clients that only connect by OAuth wait for a later version. |
| Which groups does a token reach? | Every group its person is in, now and later, worked out on each call. | A token gains a group its person joins without anyone there choosing it; `mcp_token.reaches` in that group's Activity is the notice. |
| How does an agent say which group? | `group`, a group id, on every tool; required once there is more than one group. A one-group token takes no group argument. | An agent set up while its person was in one group is refused, not misdirected, once they join a second, and has to call `list_groups`. |
| What can an agent read? | Everything its member sees in each group it reaches, except incomes. | An agent cannot explain an income-ratio split beyond the shares it is shown. It does see the split percentages its member sees, so someone who knows their own income can work out the other person's from an income-ratio split. |
| Can an agent write? | Expenses only, with a write token, and at once. | A mistaken write counts until someone edits or voids it; Activity shows which writes were the agent's. |
| Do tokens expire? | No. Revoke by hand; last use is shown. | A forgotten token works until someone notices it. |

## What could go wrong

- **A leaked token.** A read token can read the expenses and balance of every
  group its person is in, including groups they join before anyone notices. A
  write token can also add, edit and void expenses in all of them; each such
  change is in that group's audit log with the token's id, so it can be found
  and undone. Revoking it takes effect on the next call, in every group.
- **A wrong-group write.** Asking which group is an instruction the agent may
  not follow. A write that names a real group and passes its payer and
  category checks counts until someone voids it, as a wrong amount does.
- **The rate limit is per server process.** Each process counts on its own
  and a restart clears the count, so with several machines a token gets 60
  calls a minute on each.

## Connecting

Make a token in Settings → Agents, then point an MCP client at
`https://<your site>/api/mcp` with the header
`Authorization: Bearer abm_...`. In Claude Code:

```sh
claude mcp add --transport http abacus https://abacus.example.com/api/mcp \
  --header "Authorization: Bearer abm_..."
```

A missing, unknown or revoked token, or a device token (`abk_`), gets a 401
that does not say which.
