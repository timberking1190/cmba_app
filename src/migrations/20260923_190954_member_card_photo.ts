import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db, payload, req }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
   CREATE TABLE "member_photos" (
  	"id" serial PRIMARY KEY NOT NULL,
  	"owner_id" integer NOT NULL,
  	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
  	"url" varchar,
  	"thumbnail_u_r_l" varchar,
  	"filename" varchar,
  	"mime_type" varchar,
  	"filesize" numeric,
  	"width" numeric,
  	"height" numeric,
  	"focal_x" numeric,
  	"focal_y" numeric
  );
  
  ALTER TABLE "users" ADD COLUMN "member_photo_id" integer;
  ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "member_photos_id" integer;
  ALTER TABLE "member_photos" ADD CONSTRAINT "member_photos_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
  CREATE INDEX "member_photos_owner_idx" ON "member_photos" USING btree ("owner_id");
  CREATE INDEX "member_photos_updated_at_idx" ON "member_photos" USING btree ("updated_at");
  CREATE INDEX "member_photos_created_at_idx" ON "member_photos" USING btree ("created_at");
  CREATE UNIQUE INDEX "member_photos_filename_idx" ON "member_photos" USING btree ("filename");
  ALTER TABLE "users" ADD CONSTRAINT "users_member_photo_id_member_photos_id_fk" FOREIGN KEY ("member_photo_id") REFERENCES "public"."member_photos"("id") ON DELETE set null ON UPDATE no action;
  ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_member_photos_fk" FOREIGN KEY ("member_photos_id") REFERENCES "public"."member_photos"("id") ON DELETE cascade ON UPDATE no action;
  CREATE INDEX "users_member_photo_idx" ON "users" USING btree ("member_photo_id");
  CREATE INDEX "payload_locked_documents_rels_member_photos_id_idx" ON "payload_locked_documents_rels" USING btree ("member_photos_id");`)
}

export async function down({ db, payload, req }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
   ALTER TABLE "member_photos" DISABLE ROW LEVEL SECURITY;
  DROP TABLE "member_photos" CASCADE;
  ALTER TABLE "users" DROP CONSTRAINT "users_member_photo_id_member_photos_id_fk";
  
  ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT "payload_locked_documents_rels_member_photos_fk";
  
  DROP INDEX "users_member_photo_idx";
  DROP INDEX "payload_locked_documents_rels_member_photos_id_idx";
  ALTER TABLE "users" DROP COLUMN "member_photo_id";
  ALTER TABLE "payload_locked_documents_rels" DROP COLUMN "member_photos_id";`)
}
