ALTER TABLE "users" ADD COLUMN "handle" text;
--> statement-breakpoint
CREATE UNIQUE INDEX "users_handle_lower_uidx" ON "users" (lower(handle)) WHERE "handle" IS NOT NULL;
