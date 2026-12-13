CREATE TABLE "inbox_task" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"household_id" uuid NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"to_member_id" uuid,
	"title" text NOT NULL,
	"detail" text,
	"link_label" text NOT NULL,
	"link_href" text NOT NULL,
	"posted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "inbox_task" ADD CONSTRAINT "inbox_task_household_id_household_id_fk" FOREIGN KEY ("household_id") REFERENCES "public"."household"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_task" ADD CONSTRAINT "inbox_task_to_member_id_member_id_fk" FOREIGN KEY ("to_member_id") REFERENCES "public"."member"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inbox_task_one_open_per_key" ON "inbox_task" USING btree ("household_id","key") WHERE "inbox_task"."resolved_at" is null;