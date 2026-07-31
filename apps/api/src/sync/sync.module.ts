import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';
import { DeviceCleanupService } from './device-cleanup.service';
import {
  BusinessEntity,
  EventLogEntity,
  DeviceRegistryEntity,
  RefreshTokenEntity,
  SyncIngestAuditEntity,
  SyncTombstoneEntity,
  UserEntity,
} from '../entities';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      BusinessEntity,
      EventLogEntity,
      SyncIngestAuditEntity,
      SyncTombstoneEntity,
      DeviceRegistryEntity,
      RefreshTokenEntity,
      UserEntity,
    ]),
    AuthModule,
  ],
  controllers: [SyncController],
  providers: [SyncService, DeviceCleanupService],
})
export class SyncModule {}
