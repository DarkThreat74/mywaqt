CREATE TABLE "quran_tester_bookmarks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"page" integer NOT NULL,
	"label" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quran_tester_bookmarks_user_client_idx" UNIQUE("user_id","client_id")
);
--> statement-breakpoint
ALTER TABLE "quran_tester_bookmarks" ADD CONSTRAINT "quran_tester_bookmarks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
