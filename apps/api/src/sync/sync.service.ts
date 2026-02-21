import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { EventLogEntity, DeviceRegistryEntity, RefreshTokenEntity, UserEntity } from '../entities';
import { SyncEventDto } from './sync.dto';

@Injectable()
export class SyncService {
  constructor(
    @InjectRepository(EventLogEntity)
    private readonly eventLogRepo: Repository<EventLogEntity>,
    @InjectRepository(DeviceRegistryEntity)
    private readonly deviceRepo: Repository<DeviceRegistryEntity>,
    @InjectRepository(RefreshTokenEntity)
    private readonly refreshTokenRepo: Repository<RefreshTokenEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
  ) {}

  async sync(
    businessId: string,
    deviceId: string,
    cursor: string | undefined,
    events: SyncEventDto[],
    userBusinessId: string,
    userId: string,
    userRole: string,
  ) {
    // Business isolation: ensure device belongs to same business as user
    if (businessId !== userBusinessId) {
      throw new ForbiddenException('Business mismatch');
    }

    const existingDevice = await this.deviceRepo.findOne({
      where: { device_id: deviceId },
    });
    if (existingDevice && existingDevice.business_id !== businessId) {
      throw new ForbiddenException('Device not registered for this business');
    }
    if (existingDevice?.is_revoked) {
      throw new ForbiddenException('Device revoked');
    }
    if (!existingDevice) {
      await this.deviceRepo.save(
        this.deviceRepo.create({
          device_id: deviceId,
          business_id: businessId,
          user_id: userId,
          is_revoked: false,
          revoked_at: null,
          revoked_by: null,
        }),
      );
    }

    // Ingest events idempotently
    let lastSeqAccepted = 0;

    for (const event of events) {
      // Check if event already exists (idempotent)
      const existing = await this.eventLogRepo.findOne({
        where: { event_id: event.event_id },
      });

      if (existing) {
        lastSeqAccepted = Math.max(lastSeqAccepted, event.seq);
        continue;
      }

      // Parse payload_json if it's a string
      let payloadObj: object;
      if (typeof event.payload_json === 'string') {
        try {
          payloadObj = JSON.parse(event.payload_json);
        } catch {
          payloadObj = { raw: event.payload_json };
        }
      } else {
        payloadObj = event.payload_json as unknown as object;
      }

      const entry = this.eventLogRepo.create({
        event_id: event.event_id,
        business_id: businessId,
        device_id: deviceId,
        seq: event.seq,
        event_type: event.event_type,
        payload_json: payloadObj,
        created_at: new Date(event.created_at),
      });

      await this.eventLogRepo.save(entry);
      await this.applyServerSideMutations(businessId, event.event_type, payloadObj as any, userRole, userId);
      lastSeqAccepted = Math.max(lastSeqAccepted, event.seq);
    }

    // Update device last_seen
    await this.deviceRepo.update(
      { device_id: deviceId },
      { last_seen_at: new Date() },
    );

    // Fetch remote events since cursor
    const cursorSeq = cursor ? parseInt(cursor, 10) || 0 : 0;

    const remoteEvents = await this.eventLogRepo
      .createQueryBuilder('e')
      .where('e.business_id = :businessId', { businessId })
      .andWhere('e.server_seq > :cursorSeq', { cursorSeq })
      .andWhere('e.device_id != :deviceId', { deviceId })
      .orderBy('e.server_seq', 'ASC')
      .limit(500)
      .getMany();

    // Determine new cursor
    let newCursor = cursor || '0';
    if (remoteEvents.length > 0) {
      newCursor = remoteEvents[remoteEvents.length - 1].server_seq.toString();
    } else if (events.length > 0) {
      // If we ingested events but got none back, set cursor to latest server_seq
      const latest = await this.eventLogRepo
        .createQueryBuilder('e')
        .where('e.business_id = :businessId', { businessId })
        .orderBy('e.server_seq', 'DESC')
        .limit(1)
        .getOne();

      if (latest) {
        newCursor = latest.server_seq.toString();
      }
    }

    return {
      ack: { last_seq_accepted: lastSeqAccepted },
      cursor: newCursor,
      events: remoteEvents.map((e) => ({
        event_id: e.event_id,
        business_id: e.business_id,
        device_id: e.device_id,
        seq: e.seq,
        event_type: e.event_type,
        payload_json: typeof e.payload_json === 'object'
          ? JSON.stringify(e.payload_json)
          : e.payload_json,
        created_at: e.created_at.toISOString(),
      })),
    };
  }

  private async applyServerSideMutations(
    businessId: string,
    eventType: string,
    payload: any,
    userRole: string,
    userId: string,
  ): Promise<void> {
    if (eventType === 'DEVICE_REVOKED') {
      if (userRole !== 'owner') {
        throw new ForbiddenException('Only owners can revoke devices');
      }

      const deviceId = String(payload?.device_id || '').trim();
      if (!deviceId) return;

      const revokedAt = payload?.revoked_at ? new Date(payload.revoked_at) : new Date();
      const device = await this.deviceRepo.findOne({
        where: { device_id: deviceId, business_id: businessId },
      });
      if (device) {
        device.is_revoked = true;
        device.revoked_at = revokedAt;
        device.revoked_by = userId;
        await this.deviceRepo.save(device);
      }

      await this.refreshTokenRepo
        .createQueryBuilder()
        .delete()
        .from(RefreshTokenEntity)
        .where('device_id = :deviceId', { deviceId })
        .execute();

      return;
    }

    if (eventType !== 'EMPLOYEE_DEACTIVATED' && eventType !== 'EMPLOYEE_REACTIVATED') {
      return;
    }

    if (userRole !== 'owner') {
      throw new ForbiddenException('Only owners can modify employee status');
    }

    const targetUserId = String(payload?.user_id || '').trim();
    if (!targetUserId) return;

    const nextActive = eventType === 'EMPLOYEE_REACTIVATED';
    await this.userRepo.update(
      { id: targetUserId, business_id: businessId, role: 'employee' },
      { is_active: nextActive },
    );
  }
}
