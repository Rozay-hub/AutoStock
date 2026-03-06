import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { AppController } from './app.controller';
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
    ScheduleModule.forRoot(),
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
      synchronize: true,
      logging: process.env.NODE_ENV !== 'production',
    }),
    AuthModule,
    SyncModule,
    SyncSnapshotsModule,
    InvitesModule,
    ReportsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
