import 'reflect-metadata';
import { config } from 'dotenv';
config();

import { DataSource } from 'typeorm';
import {
  BusinessEntity,
  UserEntity,
  RefreshTokenEntity,
  InviteCodeEntity,
  DeviceRegistryEntity,
  EventLogEntity,
  SyncTombstoneEntity,
  SnapshotRequestAuditEntity,
  SyncIngestAuditEntity,
  PasswordResetTokenEntity,
} from './entities';

export default new DataSource({
  type: 'postgres',
  ...(process.env.DATABASE_URL
    ? { url: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } }
    : {
        host: process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.DB_PORT || '5432', 10),
        username: process.env.DB_USER || 'autostock',
        password: process.env.DB_PASSWORD || 'autostock',
        database: process.env.DB_NAME || 'autostock',
      }),
  entities: [
    BusinessEntity,
    UserEntity,
    RefreshTokenEntity,
    InviteCodeEntity,
    DeviceRegistryEntity,
    EventLogEntity,
    SyncTombstoneEntity,
    SnapshotRequestAuditEntity,
    SyncIngestAuditEntity,
    PasswordResetTokenEntity,
  ],
  migrations: ['dist/migrations/*.js'],
});
