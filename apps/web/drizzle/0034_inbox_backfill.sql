-- Custom SQL migration file, put your code below! --
-- Inbox (docs/specs/2026-12-13-inbox.md): a task for everything that already
-- waits on someone. Bills waiting for an amount and expenses that could not
-- be split go to the group; a bank that needs signing in again goes to the
-- member who connected it. Keys, words and links match what the app writes
-- (src/lib/expenses.ts, src/lib/bank.ts). Nothing existing changes, so there
-- are no audit entries to write.
INSERT INTO "inbox_task" ("household_id", "key", "kind", "to_member_id", "title", "detail", "link_label", "link_href", "posted_at", "updated_at")
SELECT e."household_id",
  'expense:' || COALESCE(e."template_lineage_id"::text || ':' || e."period", e."id"::text) || ':needs_amount',
  'bill_needs_amount',
  NULL,
  e."description" || ' is waiting for its amount',
  'Due ' || to_char(e."date", 'FMDD Mon YYYY'),
  'Enter amount',
  '/expenses/' || e."id",
  e."created_at",
  e."created_at"
FROM "expense" e
WHERE e."status" = 'needs_amount'
ORDER BY e."created_at";
--> statement-breakpoint
INSERT INTO "inbox_task" ("household_id", "key", "kind", "to_member_id", "title", "detail", "link_label", "link_href", "posted_at", "updated_at")
SELECT e."household_id",
  'expense:' || COALESCE(e."template_lineage_id"::text || ':' || e."period", e."id"::text) || ':split_failed',
  'split_failed',
  NULL,
  e."description" || ' could not be split',
  to_char(e."date", 'FMDD Mon YYYY') || ' · not in the balance: ' || CASE e."unassigned_reason"
    WHEN 'income_missing' THEN 'it is split by income, and someone''s income was not in force'
    WHEN 'all_incomes_zero' THEN 'it is split by income, and every income is zero'
    WHEN 'fixed_exceeds_total' THEN 'the fixed amounts in its rule add up to more than the total'
    WHEN 'invalid_rule' THEN 'its rule is not valid for this household'
    WHEN 'invalid_total' THEN 'its amount is not valid'
    WHEN 'ratio_unavailable' THEN 'it is split by income, and the income ratio could not be worked out'
    ELSE 'its shares could not be worked out'
  END,
  'Add the income',
  '/settings/people?cover=' || CASE
    WHEN e."template_lineage_id" IS NOT NULL THEN 'template%3A' || e."template_lineage_id"
    ELSE 'category%3A' || e."category"
  END || '#split',
  e."created_at",
  e."created_at"
FROM "expense" e
WHERE e."status" = 'unassigned'
ORDER BY e."created_at";
--> statement-breakpoint
INSERT INTO "inbox_task" ("household_id", "key", "kind", "to_member_id", "title", "detail", "link_label", "link_href")
SELECT c."household_id",
  'bank:' || c."id" || ':relink',
  'bank_relink',
  c."owner_id",
  c."institution_name" || ' needs you to sign in again',
  'New purchases stop arriving until you do.',
  'Sign in again',
  '/settings/accounts'
FROM "bank_connection" c
WHERE c."status" = 'needs_relink' AND c."removed_at" IS NULL;
