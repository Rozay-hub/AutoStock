import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { SentryModule, SentryGlobalFilter } from '@sentry/nestjs/setup';
import { AppController } from './app.controller';
import { InitialSchema1716200000000 } from './migrations/1716200000000-InitialSchema';
import { AuthModule } from './auth/auth.module';
import { SyncModule } from './sync/sync.module';
import { SyncSnapshotsModule } from './sync-snapshots/sync-snapshots.module';
import { InvitesModule } from './invites/invites.module';
import { ReportsModule } from './reports/reports.module';
import {
  BusinessEntity,
  UserEntity,
  RefreshTokenEntity,
  InviteCodeEntity,
  DeviceRegistryEntity,
  EventLogEntity,
  SnapshotRequestAuditEntity,
  SyncTombstoneEntity,
  SyncIngestAuditEntity,
  PasswordResetTokenEntity,
} from './entities';

@Module({
  imports: [
    SentryModule.forRoot(),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60000, // 1 minute window
        limit: 60,  // 60 requests per minute by default
      },
    ]),
    TypeOrmModule.forRoot({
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
        SnapshotRequestAuditEntity,
        SyncTombstoneEntity,
        SyncIngestAuditEntity,
        PasswordResetTokenEntity,
      ],
      synchronize: false,
      migrationsRun: true,
      migrations: [InitialSchema1716200000000],
      logging: process.env.NODE_ENV !== 'production',
    }),
    AuthModule,
    SyncModule,
    SyncSnapshotsModule,
    InvitesModule,
    ReportsModule,
  ],
  controllers: [AppController],
  providers: [
    {
      provide: APP_FILTER,
      useClass: SentryGlobalFilter,
    },
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
