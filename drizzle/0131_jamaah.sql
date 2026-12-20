CREATE TYPE "jamaah_role" AS ENUM('owner','admin','member');
--> statement-breakpoint
CREATE TYPE "jamaah_member_status" AS ENUM('invited','joined');
--> statement-breakpoint
CREATE TABLE "jamaah_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"invite_code" text NOT NULL UNIQUE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jamaah_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" uuid NOT NULL REFERENCES "jamaah_groups"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"role" "jamaah_role" DEFAULT 'member' NOT NULL,
	"status" "jamaah_member_status" DEFAULT 'joined' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "jamaah_members_group_user_idx" ON "jamaah_members" ("group_id","user_id");
--> statement-breakpoint
CREATE INDEX "jamaah_members_user_idx" ON "jamaah_members" ("user_id");
--> statement-breakpoint
CREATE TABLE "masjid_checkins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"date" date NOT NULL,
	"prayer_name" "prayer_name" NOT NULL,
	"masjid_id" text,
	"masjid_name" text,
	"verified" boolean NOT NULL,
	"dist_m" integer,
	"logged_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "masjid_checkins_user_date_prayer_idx" ON "masjid_checkins" ("user_id","date","prayer_name");
--> statement-breakpoint
CREATE INDEX "masjid_checkins_date_idx" ON "masjid_checkins" ("date");
