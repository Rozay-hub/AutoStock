import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Initial migration: captures the existing production schema as-is.
 * All CREATE statements use IF NOT EXISTS so this is safe to run
 * against a database that already has these tables (from synchronize: true).
 */
export class InitialSchema1716200000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // Ensure uuid-ossp extension FIRST — required by snapshot_request_audit and sync_ingest_audit defaults
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);

    // --- businesses ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "businesses" (
        "id" uuid NOT NULL,
        "name" varchar(255) NOT NULL,
        "address_street" varchar(255),
        "address_city" varchar(255),
        "address_state" varchar(255),
        "phone" varchar(50),
        "email" varchar(255),
        "allow_oversell" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_businesses" PRIMARY KEY ("id")
      )
    `);

    // --- users ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "users" (
        "id" uuid NOT NULL,
        "business_id" uuid NOT NULL,
        "full_name" varchar(255) NOT NULL,
        "email" varchar(255),
        "phone" varchar(50),
        "password_hash" varchar(255) NOT NULL,
        "role" varchar(20) NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_users" PRIMARY KEY ("id"),
        CONSTRAINT "FK_users_business" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
      )
    `);

    // --- refresh_tokens ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "refresh_tokens" (
        "id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "token_hash" varchar(255) NOT NULL,
        "token_prefix" varchar(16),
        "device_id" varchar(255) NOT NULL,
        "expires_at" TIMESTAMPTZ NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_refresh_tokens" PRIMARY KEY ("id"),
        CONSTRAINT "FK_refresh_tokens_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_refresh_tokens_token_prefix" ON "refresh_tokens" ("token_prefix")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_refresh_tokens_device_id" ON "refresh_tokens" ("device_id")`);

    // --- invite_codes ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "invite_codes" (
        "id" uuid NOT NULL,
        "business_id" uuid NOT NULL,
        "code" varchar(20) NOT NULL,
        "used_by" uuid,
        "expires_at" TIMESTAMPTZ,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_invite_codes" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_invite_codes_code" UNIQUE ("code"),
        CONSTRAINT "FK_invite_codes_business" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
        CONSTRAINT "FK_invite_codes_used_by" FOREIGN KEY ("used_by") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
      )
    `);

    // --- device_registry ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "device_registry" (
        "device_id" varchar(255) NOT NULL,
        "business_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "device_name" varchar(255),
        "is_revoked" boolean NOT NULL DEFAULT false,
        "revoked_at" TIMESTAMPTZ,
        "revoked_by" uuid,
        "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_device_registry" PRIMARY KEY ("device_id"),
        CONSTRAINT "FK_device_registry_business" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
        CONSTRAINT "FK_device_registry_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
      )
    `);

    // --- event_log ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "event_log" (
        "id" SERIAL NOT NULL,
        "event_id" uuid NOT NULL,
        "business_id" uuid NOT NULL,
        "device_id" varchar(255) NOT NULL,
        "seq" integer NOT NULL,
        "event_type" varchar(50) NOT NULL,
        "payload_json" jsonb NOT NULL,
        "server_seq" BIGSERIAL NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL,
        "received_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_event_log" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_event_log_event_id" UNIQUE ("event_id"),
        CONSTRAINT "FK_event_log_business" FOREIGN KEY ("business_id") REFERENCES "businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_event_log_business_seq" ON "event_log" ("business_id", "server_seq")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_event_log_device_seq" ON "event_log" ("device_id", "seq")`);

    // --- sync_tombstones ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "sync_tombstones" (
        "id" SERIAL NOT NULL,
        "business_id" uuid NOT NULL,
        "domain" varchar(64) NOT NULL,
        "entity_type" varchar(64) NOT NULL,
        "entity_id" varchar(128) NOT NULL,
        "deleted_at" TIMESTAMPTZ NOT NULL,
        "server_seq" bigint NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_sync_tombstones" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_sync_tombstones_business_domain_seq" ON "sync_tombstones" ("business_id", "domain", "server_seq")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_sync_tombstones_business_entity" ON "sync_tombstones" ("business_id", "entity_type", "entity_id")`);

    // --- snapshot_request_audit ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "snapshot_request_audit" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "business_id" uuid NOT NULL,
        "domain" varchar(32) NOT NULL,
        "status" varchar(32) NOT NULL,
        "since_cursor" varchar(64),
        "requested_version" varchar(64),
        "resolved_version" varchar(64),
        "response_cursor" varchar(64),
        "row_count" integer,
        "checksum" varchar(128),
        "duration_ms" integer NOT NULL,
        "error_type" varchar(64),
        "error_message" text,
        "stack_trace" text,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_snapshot_request_audit" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_snapshot_request_audit_business_domain_created" ON "snapshot_request_audit" ("business_id", "domain", "created_at")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_snapshot_request_audit_business_status_created" ON "snapshot_request_audit" ("business_id", "status", "created_at")`);

    // --- sync_ingest_audit ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "sync_ingest_audit" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "business_id" uuid NOT NULL,
        "device_id" varchar(255) NOT NULL,
        "event_id" uuid NOT NULL,
        "event_type" varchar(64) NOT NULL,
        "status" varchar(32) NOT NULL,
        "error_code" varchar(64),
        "error_message" text,
        "stack_trace" text,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_sync_ingest_audit" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_sync_ingest_audit_business_created" ON "sync_ingest_audit" ("business_id", "created_at")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_sync_ingest_audit_business_event_type_created" ON "sync_ingest_audit" ("business_id", "event_type", "created_at")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "idx_sync_ingest_audit_business_status_created" ON "sync_ingest_audit" ("business_id", "status", "created_at")`);

    // --- password_reset_tokens ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "password_reset_tokens" (
        "id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "token_hash" varchar(255) NOT NULL,
        "token_sha256" varchar(64),
        "expires_at" TIMESTAMPTZ NOT NULL,
        "used" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_password_reset_tokens" PRIMARY KEY ("id"),
        CONSTRAINT "FK_password_reset_tokens_user" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_password_reset_tokens_sha256" ON "password_reset_tokens" ("token_sha256") WHERE "token_sha256" IS NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "password_reset_tokens"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "sync_ingest_audit"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "snapshot_request_audit"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "sync_tombstones"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "event_log"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "device_registry"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "invite_codes"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "refresh_tokens"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "users"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "businesses"`);
  }
}
