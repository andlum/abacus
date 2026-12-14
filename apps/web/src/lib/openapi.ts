// The API's description, served at /api/v1/openapi.json. The iOS client (and
// an Android one later) is generated from it, so it must match what the
// routes return: openapi.test.ts calls every route and checks each answer
// against the schema here.
import { ACCOUNT_KINDS, CARD_MODES, GROUP_KINDS, EXPENSE_SOURCES, EXPENSE_STATUSES, REIMBURSEMENT_STATUSES, RULE_SOURCES, SETTLEMENT_STATUSES } from "../db/schema.ts";

type Schema = Record<string, unknown>;

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const nullable = (s: Schema) => ({ ...s, type: [s.type, "null"] });
const nullableRef = (name: string, description?: string) => ({ oneOf: [ref(name), { type: "null" }], ...(description ? { description } : {}) });
const object = (properties: Record<string, Schema>, optional: string[] = []): Schema => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter((k) => !optional.includes(k)),
  additionalProperties: false,
});
const uuid = { type: "string", format: "uuid" };
const date = { type: "string", format: "date", description: "YYYY-MM-DD" };
const instant = { type: "string", format: "date-time" };
const cents = { type: "integer", description: "Whole cents." };
const centsByMember = { type: "object", additionalProperties: { type: "integer" }, description: "Cents, keyed by member id." };

const json = (schema: Schema) => ({ content: { "application/json": { schema } } });
const ok = (description: string, schema: Schema) => ({ description, ...json(schema) });
const error = (description: string) => ({ description, ...json(ref("Error")) });
const failures = {
  "400": error("The request was refused; `error` says why, in words fit to show the person."),
  "401": error("No token, or a token that is unknown or revoked."),
};
// What the list of all expenses can be asked for; proposals belong to review.
const LISTED_STATUSES = EXPENSE_STATUSES.filter((s) => s !== "proposed" && s !== "rejected");
const idPath = (what: string) => ({ name: "id", in: "path", required: true, schema: uuid, description: `The ${what}'s id.` });

export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "Clementine API",
    version: "1",
    description:
      "Shared costs for a household. Money is integer cents; dates are YYYY-MM-DD in the household's timezone. " +
      "The server computes every split: clients show `shares` and previews, and never work a split out themselves. " +
      "Every route but `/sign-in` needs a token, sent as `Authorization: Bearer abk_...`: one from `/sign-in`, " +
      "which takes the web app's email and password, or one made under Settings → Devices.",
  },
  servers: [{ url: "/api/v1" }],
  security: [{ token: [] }],
  paths: {
    "/sign-in": {
      post: {
        operationId: "signIn",
        summary: "Sign a device in with the web app's email and password, for a device token",
        description:
          "Needs no token. The token it answers with acts for the person in their default group, " +
          "is listed under Settings → Devices like any other, and is shown only this once. " +
          "Five tries a minute from one client, and five at one email.",
        security: [],
        requestBody: {
          required: true,
          ...json(
            object({
              email: { type: "string" },
              password: { type: "string" },
              device: { type: "string", description: "A name for the device, shown under Settings → Devices." },
            }),
          ),
        },
        responses: {
          "201": ok("The device token", object({ token: { type: "string", description: "`abk_...`; send it as `Authorization: Bearer`." } })),
          "400": failures["400"],
          "401": error("The email and password don't match an account. An unknown email reads the same."),
          "403": error("The email address isn't confirmed yet, or the account isn't in a group."),
          "429": error("Too many tries; the `retry-after` header says how many seconds to wait."),
        },
      },
    },
    "/me": {
      get: {
        operationId: "getMe",
        summary: "Who the token acts for, their household, its members and its categories",
        responses: { "200": ok("You", ref("Me")), "401": failures["401"] },
      },
    },
    "/accounts": {
      get: {
        operationId: "listCardAccounts",
        summary: "The credit cards you connected, each with its latest payment",
        description: "Only your own cards. Never asks the bank, so it is quick. Agent tokens cannot call it.",
        responses: { "200": ok("Your cards", object({ accounts: { type: "array", items: ref("CardLine") } })), "401": failures["401"] },
      },
    },
    "/accounts/{id}": {
      get: {
        operationId: "getCardAccount",
        summary: "One of your cards, with its payments, newest first",
        parameters: [idPath("card")],
        responses: { "200": ok("The card", ref("CardAccount")), "401": failures["401"], "404": error("Not one of your cards; another member's card reads the same.") },
      },
      patch: {
        operationId: "setCardMode",
        summary: "Share a card's payments or keep them personal; in a business group, say whose card it is",
        description: "In a business group send `kind` instead: business or personal, fixed once anything is paid from the account, and a review cannot open until it is said. In a household send `cardMode`. Payments synced from now on follow it; earlier ones can be shared by hand with `/accounts/{id}/payments`. Only the card's owner may.",
        parameters: [idPath("card")],
        requestBody: { required: true, ...json(ref("CardModeChange")) },
        responses: { "200": ok("The card as changed", ref("CardAccount")), ...failures, "404": error("Not one of your cards.") },
      },
    },
    "/accounts/{id}/review": {
      get: {
        operationId: "getCardReview",
        summary: "A card's purchases for one payment or a date range, read from the bank now",
        description:
          "Opening a review is what reads the purchases; nothing is stored until a review is submitted. Money coming in is listed with `moneyIn` true and cannot be picked. " +
          "Answers 400 when this server has no bank set up. Agent tokens cannot call it.",
        parameters: [
          idPath("card"),
          { name: "payment", in: "query", required: false, schema: uuid, description: "A payment of this card, from `payments`: review the purchases it paid for." },
          { name: "from", in: "query", required: false, schema: date, description: "Start the range on this day, to look further back." },
        ],
        responses: { "200": ok("The purchases", ref("CardReview")), ...failures, "404": error("Not one of your cards.") },
      },
      post: {
        operationId: "submitCardReview",
        summary: "Add the picked purchases as your expenses",
        description:
          "All or none. On a shared card the purchases are taken out of the payment's shared expense, which cannot go below zero. " +
          "Each purchase is read from the bank again; amounts are never taken from the request. Agent tokens cannot call it.",
        parameters: [idPath("card")],
        requestBody: { required: true, ...json(ref("CardReviewSubmit")) },
        responses: { "200": ok("What was added", ref("CardReviewResult")), ...failures, "404": error("Not one of your cards.") },
      },
    },
    "/accounts/{id}/payments/past": {
      get: {
        operationId: "getPastCardPayments",
        summary: "A shared card's payments of the last 90 days that are not shared yet, read from the bank now",
        description:
          "Payments the sync never recorded, or recorded while the card was personal. Newest first. " +
          "Answers 400 for a personal card, or when this server has no bank set up. Agent tokens cannot call it.",
        parameters: [idPath("card")],
        responses: { "200": ok("The payments", object({ payments: { type: "array", items: ref("PastCardPayment") } })), ...failures, "404": error("Not one of your cards.") },
      },
    },
    "/accounts/{id}/payments": {
      post: {
        operationId: "shareCardPayment",
        summary: "Share one earlier payment of a shared card",
        description:
          "The payment is read from the bank again and must be a posted dollar payment to this card in the last 90 days; the amount is never taken from the request. " +
          "It becomes a shared expense you paid, split the usual way, and its review opens with `payment` set to the returned id. Answers 400 when it is already shared. Agent tokens cannot call it.",
        parameters: [idPath("card")],
        requestBody: { required: true, ...json(ref("CardPaymentShare")) },
        responses: { "200": ok("The payment, now shared", ref("CardPayment")), ...failures, "404": error("Not one of your cards.") },
      },
    },
    "/balance": {
      get: {
        operationId: "getBalance",
        summary: "Who owes whom, and every expense and payment behind it",
        description:
          "`net`, `owes` and `entries` count posted expenses and recorded payments. In a business group, an expense " +
          "paid from a personal account is left out of them: the business owes it back in full to the member who paid, " +
          "which `owedBack` reports. Its shares are still stored on the expense.",
        responses: { "200": ok("The balance", ref("Balance")), "401": failures["401"] },
      },
    },
    "/attention": {
      get: {
        operationId: "getAttention",
        summary: "Expenses waiting for someone to act",
        responses: { "200": ok("What needs attention", ref("Attention")), "401": failures["401"] },
      },
    },
    "/inbox": {
      get: {
        operationId: "getInbox",
        summary: "What needs the token's member to act: bills waiting for an amount, splits that failed, a bank to sign in to again",
        responses: { "200": ok("The inbox", ref("Inbox")), "401": failures["401"] },
      },
    },
    "/months/{month}/expenses": {
      get: {
        operationId: "listMonthExpenses",
        summary: "Every expense dated in a month, voided and replaced ones included",
        parameters: [{ name: "month", in: "path", required: true, schema: { type: "string", pattern: "^\\d{4}-\\d{2}$" }, description: "YYYY-MM" }],
        responses: {
          "200": ok("The month", object({ month: { type: "string" }, expenses: { type: "array", items: ref("Expense") } })),
          "401": failures["401"],
          "404": error("Not a month."),
        },
      },
    },
    "/expenses": {
      get: {
        operationId: "listExpenses",
        summary: "Every expense, newest first, a page at a time, narrowed by filters",
        description:
          "Ordered by date, then when each was entered, then id, newest first. Filters combine: an expense must pass all that are given. " +
          "Proposals and the ones turned down are never listed. Pass `nextCursor` back as `cursor` for the next page.",
        parameters: [
          { name: "from", in: "query", required: false, schema: date, description: "Dated on or after this day." },
          { name: "to", in: "query", required: false, schema: date, description: "Dated on or before this day." },
          { name: "category", in: "query", required: false, schema: ref("Category"), description: "Only this category." },
          { name: "payer", in: "query", required: false, schema: uuid, description: "Only those this member paid." },
          { name: "account", in: "query", required: false, schema: { type: "string" }, description: "An account's id, or `none` for expenses with no account." },
          { name: "accountKind", in: "query", required: false, schema: { type: "string", enum: [...ACCOUNT_KINDS] }, description: "Only those paid from an account of this kind. Accounts have a kind in a business group only." },
          { name: "source", in: "query", required: false, schema: { type: "string", enum: [...EXPENSE_SOURCES] }, description: "How the expense came to exist." },
          {
            name: "status",
            in: "query",
            required: false,
            schema: { type: "string", enum: ["live", "all", ...LISTED_STATUSES], default: "live" },
            description: "`live` is every expense that counts (posted, unassigned, needs_amount); `all` adds replaced and voided ones.",
          },
          { name: "minCents", in: "query", required: false, schema: { type: "integer", minimum: 0 }, description: "Of at least this amount." },
          { name: "maxCents", in: "query", required: false, schema: { type: "integer", minimum: 0 }, description: "Of at most this amount." },
          { name: "q", in: "query", required: false, schema: { type: "string", maxLength: 100 }, description: "Text to find in the description, ignoring case." },
          { name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 200, default: 50 }, description: "How many to return." },
          { name: "cursor", in: "query", required: false, schema: { type: "string" }, description: "The `nextCursor` of the page before." },
        ],
        responses: { "200": ok("The matching expenses", ref("ExpenseList")), ...failures },
      },
      post: {
        operationId: "createExpense",
        summary: "Add a one-time expense",
        description: "Split by the household's rules, or by `rule` for this expense only.",
        requestBody: { required: true, ...json(ref("NewExpense")) },
        responses: { "201": ok("The expense as saved", ref("Expense")), ...failures },
      },
    },
    "/expenses/preview": {
      post: {
        operationId: "previewExpense",
        summary: "What an expense would split to, without saving it",
        requestBody: { required: true, ...json(ref("ExpensePreviewRequest")) },
        responses: { "200": ok("The split it would get", ref("SplitPreview")), ...failures },
      },
    },
    "/expenses/{id}": {
      get: {
        operationId: "getExpense",
        summary: "One expense",
        parameters: [idPath("expense")],
        responses: { "200": ok("The expense", ref("Expense")), "401": failures["401"], "404": error("No such expense in your household.") },
      },
    },
    "/expenses/{id}/void": {
      post: {
        operationId: "voidExpense",
        summary: "Void an expense: it stays in the history and leaves the balance",
        parameters: [idPath("expense")],
        responses: { "200": ok("The voided expense", ref("Expense")), ...failures, "404": error("Not an expense id.") },
      },
    },
    "/settlements": {
      get: {
        operationId: "listSettlements",
        summary: "Payments between members, oldest first, voided ones included",
        responses: {
          "200": ok("The payments", object({ settlements: { type: "array", items: ref("Settlement") } })),
          "401": failures["401"],
        },
      },
      post: {
        operationId: "recordSettlement",
        summary: "Record a payment from one member to another",
        requestBody: { required: true, ...json(ref("NewSettlement")) },
        responses: { "201": ok("The payment as saved", ref("Settlement")), ...failures },
      },
    },
    "/settlements/{id}": {
      put: {
        operationId: "editSettlement",
        summary: "Edit a payment: the old one is voided and kept, and a new one points back at it",
        parameters: [idPath("payment")],
        requestBody: { required: true, ...json(ref("SettlementEdit")) },
        responses: {
          "200": ok("The new payment, whose supersedesId is the old one's id. Saved with nothing changed, the payment as it was.", ref("Settlement")),
          ...failures,
          "404": error("Not a well-formed id. An unknown id, another group's, or one already replaced or voided is refused with 400."),
        },
      },
    },
    "/settlements/{id}/void": {
      post: {
        operationId: "voidSettlement",
        summary: "Void a payment",
        parameters: [idPath("payment")],
        responses: { "200": ok("The voided payment", ref("Settlement")), ...failures, "404": error("Not a well-formed id. An unknown id, another group's, or one already voided is refused with 400.") },
      },
    },
    "/reimbursements": {
      get: {
        operationId: "listReimbursements",
        summary: "A business paying members back, oldest first, voided ones included",
        responses: {
          "200": ok("The repayments", object({ reimbursements: { type: "array", items: ref("Reimbursement") } })),
          "401": failures["401"],
        },
      },
      post: {
        operationId: "recordReimbursement",
        summary: "Record the business paying a member back for costs paid on a personal account",
        description: "Only in a business group. `accountId`, when given, must be one of the group's business accounts in use.",
        requestBody: { required: true, ...json(ref("NewReimbursement")) },
        responses: { "201": ok("The repayment as saved", ref("Reimbursement")), ...failures },
      },
    },
    "/reimbursements/{id}/void": {
      post: {
        operationId: "voidReimbursement",
        summary: "Void a repayment",
        parameters: [idPath("repayment")],
        responses: { "200": ok("The voided repayment", ref("Reimbursement")), ...failures, "404": error("Not a well-formed id. An unknown id, another group's, or one already voided is refused with 400.") },
      },
    },
    "/openapi.json": {
      get: {
        operationId: "getOpenApi",
        summary: "This description",
        security: [],
        responses: { "200": ok("The OpenAPI document", { type: "object" }) },
      },
    },
  },
  components: {
    securitySchemes: { token: { type: "http", scheme: "bearer", description: "A token from Settings → Devices." } },
    schemas: {
      Error: object({ error: { type: "string" } }),
      Member: object({ id: uuid, displayName: { type: "string" } }),
      Me: object({
        me: object({ id: uuid, displayName: { type: "string" }, email: { type: "string" } }),
        household: object({
          id: uuid,
          name: { type: "string" },
          kind: { type: "string", enum: [...GROUP_KINDS], description: "What the group is. A token acts in one group." },
          timezone: { type: "string" },
        }),
        members: { type: "array", items: ref("Member") },
        categories: {
          type: "array",
          items: ref("CategoryChoice"),
          description: "The categories to offer for a new expense. Removed ones are left out, though older expenses may still name them.",
        },
        accounts: {
          type: "array",
          items: ref("Account"),
          description: "The accounts the group pays from, archived ones too, since older expenses may name them. Offer only the ones not archived for a new expense.",
        },
        today: { ...date, description: "Today in the household's timezone." },
      }),
      Account: object({
        id: uuid,
        name: { type: "string" },
        lastFour: nullable({ type: "string", description: "The last four digits of the card or account, when given." }),
        kind: nullable({
          type: "string",
          enum: [...ACCOUNT_KINDS, null],
          description: "In a business group, whether the account is personal or business. Null in a household.",
        }),
        archived: { type: "boolean", description: "No longer offered for a new expense." },
      }),
      CardMode: { type: "string", enum: [...CARD_MODES], description: "`shared`: the card's payments become shared expenses. `personal`: they stay yours." },
      CardPayment: object({
        id: uuid,
        accountId: uuid,
        date,
        amountCents: cents,
        mode: ref("CardMode"),
        expenseId: nullable({ ...uuid, description: "The shared expense this payment made. Null on a personal card." }),
        stillSharedCents: { ...cents, description: "What of the payment is still shared, after purchases were taken out of it." },
      }),
      PastCardPayment: object({
        plaidTransactionId: { type: "string" },
        date,
        amountCents: { ...cents, description: "What was paid, positive." },
        description: { type: "string" },
        paymentId: nullable({ ...uuid, description: "The payment the sync recorded while the card was personal. Null when it never saw it." }),
      }),
      CardPaymentShare: object({ plaidTransactionId: { type: "string", description: "From the list of earlier payments." } }),
      CardLine: object({
        id: uuid,
        name: { type: "string" },
        lastFour: nullable({ type: "string" }),
        institutionName: { type: "string" },
        cardMode: ref("CardMode"),
        kind: nullable({ type: "string", enum: ["personal", "business", null], description: "In a business group, whose card it is; null until its owner says, and a review cannot open until then. Always null in a household." }),
        shareAll: { type: "boolean", description: "Every purchase is shared as it comes in, so there is nothing to review." },
        reviewedThrough: nullable({ ...date, description: "On a personal card, the day its review last reached." }),
        needsRelink: { type: "boolean", description: "The bank must be signed in to again, in Settings → Bank." },
        latestPayment: nullableRef("CardPayment"),
      }),
      CardAccount: object({
        id: uuid,
        name: { type: "string" },
        lastFour: nullable({ type: "string" }),
        institutionName: { type: "string" },
        cardMode: ref("CardMode"),
        kind: nullable({ type: "string", enum: ["personal", "business", null], description: "In a business group, whose card it is; null until its owner says, and a review cannot open until then. Always null in a household." }),
        shareAll: { type: "boolean" },
        reviewedThrough: nullable(date),
        needsRelink: { type: "boolean" },
        latestPayment: nullableRef("CardPayment"),
        payments: { type: "array", items: ref("CardPayment"), description: "Newest first; the latest 24." },
      }),
      CardModeChange: object(
        {
          cardMode: { ...ref("CardMode"), description: "A household's card only." } as never,
          kind: { type: "string", enum: ["personal", "business"], description: "A business group's card only: whose card it is. Fixed once anything is paid from the account." },
        },
        ["cardMode", "kind"],
      ),
      CardReviewLine: object({
        plaidTransactionId: { type: "string" },
        date,
        amountCents: { ...cents, description: "Negative for money in, which `moneyIn` also says." },
        description: { type: "string" },
        moneyIn: { type: "boolean", description: "A refund or a payment: shown, never picked." },
        cardPayment: { type: "boolean", description: "Money in that is a payment to the card, not a refund." },
        addedExpenseId: nullable({ ...uuid, description: "The expense it already is, when added." }),
        suggestion: nullable(
          object({
            kind: { type: "string", enum: ["recurring", "bill", "added"], description: "added: already an expense of its own that no payment has taken out; picking it takes it out of this payment." },
            expenseId: uuid,
            name: { type: "string" },
          }),
        ),
        ticked: { type: "boolean", description: "Whether the screen starts it ticked." },
        picked: { type: "boolean", description: "The starting tick as a business group means it: every purchase on a business card, none on a personal card. In a household, the same as `ticked`." },
        category: { ...ref("Category"), description: "The category its row starts in: the one last logged for this merchant in a business group, else `other`." } as never,
      }),
      CardReview: object({
        account: object({ id: uuid, name: { type: "string" }, lastFour: nullable({ type: "string" }), cardMode: ref("CardMode"), kind: nullable({ type: "string", enum: ["personal", "business", null] }) }),
        groupKind: { type: "string", enum: ["household", "business"], description: "A business group's review is pick, label, log: no card payment is involved." },
        splits: { type: "boolean", description: "Whether the group has two or more members, so a purchase can be split. False: leave `rule` out." },
        from: date,
        to: date,
        payment: nullableRef("CardPayment"),
        payments: { type: "array", items: ref("CardPayment") },
        lines: { type: "array", items: ref("CardReviewLine") },
      }),
      CardReviewPick: object(
        {
          plaidTransactionId: { type: "string" },
          description: { type: "string", description: "Defaults to the bank's description." },
          category: ref("Category"),
          rule: ref("Rule"),
          vendor: nullable({ type: "string", description: "Who was paid. Defaults to the bank's name for the merchant." }),
          note: nullable({ type: "string", description: "What it was for." }),
          businessUseBp: { type: "integer", minimum: 1, maximum: 10000, description: "How much of it was for the business, in basis points. 10000 (100%) unless given; below that only in a business group, with `useBasis`." },
          useBasis: nullable({ type: "string", description: "The one-line reason for a share below 100%. Required then." }),
          tieTo: { ...uuid, description: "The suggestion's expenseId: a recurring cost or a bill waiting for its amount is tied to the purchase; an expense already added is taken out of the payment. Nothing new is added." },
        },
        ["description", "category", "rule", "tieTo", "vendor", "note", "businessUseBp", "useBasis"],
      ),
      CardReviewSubmit: object(
        {
          payment: { ...uuid, description: "The payment being reviewed, as in the GET." },
          from: { ...date, description: "The range start, as in the GET." },
          items: { type: "array", items: ref("CardReviewPick"), minItems: 1 },
        },
        ["payment", "from"],
      ),
      CardReviewResult: object({
        expenses: { type: "array", items: ref("Expense") },
        paymentExpense: nullableRef("Expense", "The shared payment's expense after the purchases came out of it. Null on a personal card."),
        from: date,
        to: date,
      }),
      Category: {
        type: "string",
        description: "The slug of one of the group's categories, as listed by /me. Each group keeps its own list. Left out, it is `other`.",
      },
      CategoryChoice: object({
        slug: ref("Category"),
        label: { type: "string", description: "What people call it." },
        taxLine: nullable({ type: "string", description: "The line of the tax form it reports on, like `24b`. A guide; null when none is set." }),
        halfDeductible: { type: "boolean", description: "Meals: counted at half." },
      }),
      Expense: object({
        id: uuid,
        date,
        description: { type: "string" },
        category: ref("Category"),
        accountId: nullable({ ...uuid, description: "The account it was paid from, as listed by /me. Null when not recorded." }),
        vendor: nullable({ type: "string", description: "Who was paid, apart from the description." }),
        note: nullable({ type: "string", description: "What it was for." }),
        businessUseBp: { type: "integer", minimum: 1, maximum: 10000, description: "How much of it was for the business, in basis points; 10000 is all of it. `totalCents` stays the whole amount: what a business owes back, and a year's totals, count this part." },
        useBasis: nullable({ type: "string", description: "The reason for a share below 100%. Null at 100%." }),
        totalCents: nullable({ ...cents, description: "Null while a recurring bill waits for its amount, and on one voided while it waited." }),
        payerId: uuid,
        status: { type: "string", enum: [...EXPENSE_STATUSES] },
        source: { type: "string", enum: [...EXPENSE_SOURCES] },
        ruleSource: nullable({ type: "string", enum: [...RULE_SOURCES, null] }),
        unassignedReason: nullable({ type: "string" }),
        templateLineageId: nullable(uuid),
        period: nullable({ type: "string" }),
        supersedesId: nullable(uuid),
        shares: { ...centsByMember, description: "Each member's share in cents; sums to totalCents. Empty unless posted." },
        createdAt: instant,
      }),
      ExpenseList: object({
        expenses: { type: "array", items: ref("Expense") },
        nextCursor: nullable({ type: "string", description: "Pass as `cursor` for the next page; null on the last page." }),
        count: { type: "integer", description: "How many expenses match, beyond this page." },
        totalCents: {
          ...cents,
          description: "The sum of every match that counts (not replaced, not voided, and with an amount), beyond this page.",
        },
      }),
      NewExpense: object(
        {
          description: { type: "string" },
          totalCents: { ...cents, minimum: 1 },
          date: { ...date, description: "Defaults to today; cannot be later than today." },
          category: ref("Category"),
          accountId: nullable({
            ...uuid,
            description: "The account it was paid from, as listed by /me; not an archived one. Null or left out when not recorded.",
          }),
          payerId: { ...uuid, description: "Defaults to you." },
          rule: ref("Rule"),
          vendor: nullable({ type: "string", description: "Who was paid, apart from the description." }),
          note: nullable({ type: "string", description: "What it was for." }),
          businessUseBp: { type: "integer", minimum: 1, maximum: 10000, description: "How much of it was for the business, in basis points. 10000 (100%) unless given; below that only in a business group, with `useBasis`." },
          useBasis: nullable({ type: "string", description: "The one-line reason for a share below 100%. Required then." }),
        },
        ["date", "category", "accountId", "payerId", "rule", "vendor", "note", "businessUseBp", "useBasis"],
      ),
      ExpensePreviewRequest: object(
        {
          totalCents: { ...cents, minimum: 1 },
          date: { ...date, description: "Whose rules apply. Defaults to today." },
          category: ref("Category"),
          payerId: { ...uuid, description: "Defaults to you." },
          rule: ref("Rule"),
        },
        ["date", "category", "payerId", "rule"],
      ),
      SplitPreview: {
        oneOf: [
          object({
            ok: { type: "boolean", const: true },
            shares: centsByMember,
            rule: { type: "string", description: "The rule, in words." },
            why: { type: "string", description: "Why this rule applies, in words." },
            isDefault: { type: "boolean", description: "Split by the built-in 50/50 because nothing else applies." },
            ratio: nullable({ type: "string" }),
            leftoverCents: { type: "integer" },
            effect: { type: "string", description: "What it does to the balance, in words." },
          }),
          object({
            ok: { type: "boolean", const: false },
            rule: nullable({ type: "string" }),
            why: { type: "string" },
            reason: { type: "string", description: "The code behind `why`, such as `income_missing`." },
          }),
        ],
      },
      BaseRule: {
        oneOf: [
          object({ kind: { type: "string", const: "even" } }),
          object({ kind: { type: "string", const: "income_proportional" } }),
          object({
            kind: { type: "string", const: "percent" },
            bp: { type: "object", additionalProperties: { type: "integer" }, description: "Basis points keyed by member id; sum to 10000." },
          }),
        ],
      },
      Rule: {
        description: "How to split. Every member id must belong to the household.",
        oneOf: [
          ref("BaseRule"),
          object({
            kind: { type: "string", const: "fixed_plus_remainder" },
            fixedCents: centsByMember,
            remainder: ref("BaseRule"),
          }),
        ],
      },
      Balance: object({
        net: { ...centsByMember, description: "Positive: the household owes this member. Negative: this member owes." },
        owes: { type: "array", items: object({ from: uuid, to: uuid, amountCents: cents }) },
        entries: {
          type: "array",
          items: object({
            kind: { type: "string", enum: ["expense", "settlement"] },
            id: uuid,
            date,
            description: { type: "string" },
            effect: centsByMember,
          }),
        },
        owedBack: ref("OwedBack"),
      }, ["owedBack"]),
      OwedBack: {
        ...object({
          members: {
            type: "array",
            items: object({
              memberId: uuid,
              personalPaidCents: {
                ...cents,
                description: "Costs with an amount (posted, or not split) this member paid on a personal account.",
              },
              repaidCents: { ...cents, description: "Repayments to this member, not voided." },
              owedCents: {
                ...cents,
                description: "What the business owes this member: the first less the second. Negative: the member owes the business.",
              },
            }),
          },
          untaggedCount: { type: "integer", description: "Expenses with an amount (posted, or not split) and no account, which are not counted." },
          untaggedCents: { ...cents, description: "The total of those expenses." },
        }),
        description: "Only in a business group: what the business owes the members who paid its costs with their own money.",
      },
      Attention: object({
        needsAmount: { type: "array", items: ref("Expense") },
        unassigned: { type: "array", items: ref("Expense") },
        onDefault: { type: "array", items: object({ lineageId: uuid, name: { type: "string" }, category: ref("Category") }) },
        count: { type: "integer" },
      }),
      Inbox: object({
        tasks: {
          type: "array",
          description: "Oldest first. Each has one way out, a link.",
          items: object({
            key: { type: "string", description: "Names the thing the task is about." },
            kind: { type: "string", enum: ["bill_needs_amount", "split_failed", "bank_relink"] },
            title: { type: "string" },
            detail: nullable({ type: "string" }),
            link: object({ label: { type: "string" }, href: { type: "string", description: "A path in the web app." } }),
            postedAt: instant,
          }),
        },
        count: { type: "integer" },
        state: { type: "string", enum: ["quiet", "new"], description: "`new` when count is more than zero." },
      }),
      Settlement: object({
        id: uuid,
        fromMemberId: uuid,
        toMemberId: uuid,
        amountCents: cents,
        date,
        note: { type: "string" },
        status: { type: "string", enum: [...SETTLEMENT_STATUSES] },
        supersedesId: nullable({ ...uuid, description: "The payment this one replaced when it was edited. Null when it replaced nothing." }),
        createdAt: instant,
        createdBy: uuid,
      }),
      Reimbursement: object({
        id: uuid,
        memberId: uuid,
        amountCents: cents,
        date,
        accountId: nullable({ ...uuid, description: "The business account it was paid from. Null when not recorded." }),
        note: { type: "string" },
        status: { type: "string", enum: [...REIMBURSEMENT_STATUSES] },
        createdAt: instant,
        createdBy: uuid,
      }),
      NewReimbursement: object(
        {
          memberId: uuid,
          amountCents: { ...cents, minimum: 1 },
          date: { ...date, description: "Defaults to today; cannot be later than today." },
          accountId: nullable({
            ...uuid,
            description: "The business account it was paid from, as listed by /me; not a personal or archived one. Null or left out when not recorded.",
          }),
          note: { type: "string" },
        },
        ["date", "accountId", "note"],
      ),
      NewSettlement: object(
        {
          fromMemberId: uuid,
          toMemberId: uuid,
          amountCents: { ...cents, minimum: 1 },
          date: { ...date, description: "Defaults to today; cannot be later than today." },
          note: { type: "string" },
        },
        ["date", "note"],
      ),
      SettlementEdit: object(
        {
          fromMemberId: uuid,
          toMemberId: uuid,
          amountCents: { ...cents, minimum: 1 },
          date: { ...date, description: "Cannot be later than today." },
          note: { type: "string", description: "Left out, the note is cleared." },
        },
        ["note"],
      ),
    },
  },
} as const;
