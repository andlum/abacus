-- Agent tokens can reach every group their person is in. Every token made
-- until now reaches its one group, as before.
ALTER TABLE "mcp_token" ADD COLUMN "reach" text DEFAULT 'group' NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_token" ALTER COLUMN "reach" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "mcp_token" ADD COLUMN "auth_user_id" text;--> statement-breakpoint
CREATE INDEX "mcp_token_auth_user_id" ON "mcp_token" USING btree ("auth_user_id");--> statement-breakpoint
ALTER TABLE "mcp_token" ADD CONSTRAINT "mcp_token_reach" CHECK ("mcp_token"."reach" in ('group', 'all'));
