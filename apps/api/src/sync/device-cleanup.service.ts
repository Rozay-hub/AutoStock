import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import { DeviceRegistryEntity } from '../entities';

@Injectable()
export class DeviceCleanupService {
  private readonly logger = new Logger(DeviceCleanupService.name);

  // Cleanup thresholds (in days)
  private readonly REVOKED_RETENTION_DAYS = 90;
  private readonly STALE_DEVICE_DAYS = 365;

  constructor(
    @InjectRepository(DeviceRegistryEntity)
    private readonly deviceRepo: Repository<DeviceRegistryEntity>,
  ) {}

  /**
   * Runs daily at 3 AM UTC to clean up old device registrations
   */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async cleanupStaleDevices(): Promise<void> {
    const startedAt = Date.now();
    this.logger.log('Starting device registry cleanup job');

    try {
      // Clean up devices that have been revoked for more than REVOKED_RETENTION_DAYS
      const revokedCutoff = new Date();
      revokedCutoff.setDate(revokedCutoff.getDate() - this.REVOKED_RETENTION_DAYS);

      const revokedResult = await this.deviceRepo.delete({
        is_revoked: true,
        revoked_at: LessThan(revokedCutoff),
      });

      const revokedCount = revokedResult.affected || 0;
      if (revokedCount > 0) {
        this.logger.log(
          `Cleaned up ${revokedCount} revoked devices older than ${this.REVOKED_RETENTION_DAYS} days`,
        );
      }

      // Clean up devices that haven't been seen in STALE_DEVICE_DAYS
      const staleCutoff = new Date();
      staleCutoff.setDate(staleCutoff.getDate() - this.STALE_DEVICE_DAYS);

      const staleResult = await this.deviceRepo.delete({
        is_revoked: false,
        last_seen_at: LessThan(staleCutoff),
      });

      const staleCount = staleResult.affected || 0;
      if (staleCount > 0) {
        this.logger.log(
          `Cleaned up ${staleCount} stale devices not seen in ${this.STALE_DEVICE_DAYS} days`,
        );
      }

      const totalCleaned = revokedCount + staleCount;
      const durationMs = Date.now() - startedAt;
      this.logger.log(
        `Device cleanup completed: ${totalCleaned} total devices removed in ${durationMs}ms`,
      );
    } catch (error: any) {
      this.logger.error(
        `Device cleanup failed: ${error?.message}`,
        error?.stack,
      );
    }
  }

  /**
   * Manual trigger for device cleanup (useful for testing or admin actions)
   */
  async manualCleanup(): Promise<{
    revokedCount: number;
    staleCount: number;
    totalCount: number;
  }> {
    const revokedCutoff = new Date();
    revokedCutoff.setDate(revokedCutoff.getDate() - this.REVOKED_RETENTION_DAYS);

    const revokedResult = await this.deviceRepo.delete({
      is_revoked: true,
      revoked_at: LessThan(revokedCutoff),
    });

    const staleCutoff = new Date();
    staleCutoff.setDate(staleCutoff.getDate() - this.STALE_DEVICE_DAYS);

    const staleResult = await this.deviceRepo.delete({
      is_revoked: false,
      last_seen_at: LessThan(staleCutoff),
    });

    const revokedCount = revokedResult.affected || 0;
    const staleCount = staleResult.affected || 0;

    return {
      revokedCount,
      staleCount,
      totalCount: revokedCount + staleCount,
    };
  }

  /**
   * Get device registry statistics
   */
  async getDeviceStats(): Promise<{
    total: number;
    active: number;
    revoked: number;
    stale: number;
    pendingCleanup: number;
  }> {
    const total = await this.deviceRepo.count();
    const revoked = await this.deviceRepo.count({
      where: { is_revoked: true },
    });
    const active = total - revoked;

    const staleCutoff = new Date();
    staleCutoff.setDate(staleCutoff.getDate() - this.STALE_DEVICE_DAYS);
    const stale = await this.deviceRepo.count({
      where: {
        is_revoked: false,
        last_seen_at: LessThan(staleCutoff),
      },
    });

    const revokedCutoff = new Date();
    revokedCutoff.setDate(revokedCutoff.getDate() - this.REVOKED_RETENTION_DAYS);
    const revokedPendingCleanup = await this.deviceRepo.count({
      where: {
        is_revoked: true,
        revoked_at: LessThan(revokedCutoff),
      },
    });

    const pendingCleanup = revokedPendingCleanup + stale;

    return {
      total,
      active,
      revoked,
      stale,
      pendingCleanup,
    };
  }
}
