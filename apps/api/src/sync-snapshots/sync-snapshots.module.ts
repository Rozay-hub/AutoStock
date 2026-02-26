import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { SnapshotRequestAuditEntity } from '../entities';
import {
  InternalSyncDiagnosticsController,
  SyncSnapshotsController,
} from './sync-snapshots.controller';
import { SyncSnapshotsRepository } from './sync-snapshots.repository';
import { SyncSnapshotsService } from './sync-snapshots.service';

@Module({
  imports: [AuthModule, TypeOrmModule.forFeature([SnapshotRequestAuditEntity])],
  controllers: [SyncSnapshotsController, InternalSyncDiagnosticsController],
  providers: [SyncSnapshotsService, SyncSnapshotsRepository],
  exports: [SyncSnapshotsService],
})
export class SyncSnapshotsModule {}
