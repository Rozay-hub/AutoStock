import { Injectable, ForbiddenException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  BusinessEntity,
  EventLogEntity,
  DeviceRegistryEntity,
  RefreshTokenEntity,
  SyncIngestAuditEntity,
  SyncTombstoneEntity,
  UserEntity,
} from '../entities';
import { SyncEventDto } from './sync.dto';

type SyncEventStatus = 'applied' | 'duplicate' | 'rejected' | 'conflict';

type SyncEventResult = {
  eventId: string;
  status: SyncEventStatus;
  errorCode?: string;
  message?: string;
  stackTrace?: string;
  conflict?: {
    entityType: string;
    entityId: string;
    serverSnapshot: {
      eventId: string;
      eventType: string;
      updatedAt: string | null;
      payload: any;
    };
  };
};

type ConflictSpec = {
  entityType: 'product' | 'inventory' | 'customer' | 'variant';
  entityId: string;
  entityField: 'product_id' | 'customer_id' | 'variant_id';
  eventTypes: string[];
  clientLastSeenAt: string;
  forceAllowed: boolean;
};

class InsufficientStockError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InsufficientStockError';
  }
}

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    @InjectRepository(BusinessEntity)
    private readonly businessRepo: Repository<BusinessEntity>,
    @InjectRepository(EventLogEntity)
    private readonly eventLogRepo: Repository<EventLogEntity>,
    @InjectRepository(SyncIngestAuditEntity)
    private readonly ingestAuditRepo: Repository<SyncIngestAuditEntity>,
    @InjectRepository(SyncTombstoneEntity)
    private readonly tombstoneRepo: Repository<SyncTombstoneEntity>,
    @InjectRepository(DeviceRegistryEntity)
    private readonly deviceRepo: Repository<DeviceRegistryEntity>,
    @InjectRepository(RefreshTokenEntity)
    private readonly refreshTokenRepo: Repository<RefreshTokenEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
  ) {}

  async ingestEvents(
    businessId: string,
    deviceId: string,
    events: SyncEventDto[],
    userBusinessId: string,
    userId: string,
    userRole: string,
  ): Promise<{
    results: SyncEventResult[];
    serverTime: string;
    serverCursorAfterApply: string;
    canPullSnapshots: boolean;
  }> {
    await this.ensureDeviceAccess(businessId, deviceId, userBusinessId, userId);

    const results: SyncEventResult[] = [];
    for (const event of events) {
      const result = await this.ingestSingleEvent({
        businessId,
        deviceId,
        event,
        userRole,
        userId,
      });
      results.push(result);
    }
    if (events.length > 0) {
      await this.ingestAuditRepo.insert(
        events.map((event, index) => {
          const result = results[index];
          return this.ingestAuditRepo.create({
            business_id: businessId,
            device_id: deviceId,
            event_id: event.event_id,
            event_type: event.event_type,
            status: result?.status || 'rejected',
            error_code: result?.errorCode || null,
            error_message: result?.message || null,
            stack_trace: result?.stackTrace || null,
          });
        }),
      );
    }

    await this.deviceRepo.update(
      { device_id: deviceId },
      { last_seen_at: new Date() },
    );

    const cursorAfter = await this.eventLogRepo
      .createQueryBuilder('e')
      .select(`COALESCE(MAX(e.server_seq)::text, '0')`, 'cursor')
      .where('e.business_id = :businessId', { businessId })
      .getRawOne<{ cursor: string }>();

    const canPullSnapshots = !results.some(
      (row) => row.status === 'rejected' || row.status === 'conflict',
    );

    return {
      results,
      serverTime: new Date().toISOString(),
      serverCursorAfterApply: String(cursorAfter?.cursor || '0'),
      canPullSnapshots,
    };
  }

  async fetchChanges(
    businessId: string,
    deviceId?: string,
    cursor?: string,
    limit?: number,
    includeSelf = false,
    userBusinessId?: string,
    userId?: string,
  ): Promise<{
    changes: Array<{
      event_id: string;
      business_id: string;
      device_id: string;
      seq: number;
      event_type: string;
      payload_json: string;
      created_at: string;
    }>;
    nextCursor: string;
    serverTime: string;
  }> {
    if (deviceId && userBusinessId && userId) {
      await this.ensureDeviceAccess(businessId, deviceId, userBusinessId, userId);
    }

    const cursorSeq = cursor ? parseInt(cursor, 10) || 0 : 0;
    const safeLimit = Math.max(1, Math.min(limit ?? 500, 1000));

    const qb = this.eventLogRepo
      .createQueryBuilder('e')
      .where('e.business_id = :businessId', { businessId })
      .andWhere('e.server_seq > :cursorSeq', { cursorSeq });

    if (deviceId && !includeSelf) {
      qb.andWhere('e.device_id != :deviceId', { deviceId });
    }

    const remoteEvents = await qb
      .orderBy('e.server_seq', 'ASC')
      .limit(safeLimit)
      .getMany();

    const nextCursor = remoteEvents.length > 0
      ? remoteEvents[remoteEvents.length - 1].server_seq.toString()
      : (cursor || '0');

    return {
      changes: remoteEvents.map((e) => ({
        event_id: e.event_id,
        business_id: e.business_id,
        device_id: e.device_id,
        seq: e.seq,
        event_type: e.event_type,
        payload_json: typeof e.payload_json === 'object'
          ? JSON.stringify(e.payload_json)
          : String(e.payload_json),
        created_at: e.created_at.toISOString(),
      })),
      nextCursor,
      serverTime: new Date().toISOString(),
    };
  }

  async syncLegacy(
    businessId: string,
    deviceId: string,
    cursor: string | undefined,
    events: SyncEventDto[],
    userBusinessId: string,
    userId: string,
    userRole: string,
    includeSelf = false,
  ) {
    const ingest = await this.ingestEvents(
      businessId,
      deviceId,
      events,
      userBusinessId,
      userId,
      userRole,
    );
    const changes = await this.fetchChanges(businessId, deviceId, cursor, 500, includeSelf);

    const acceptedEventIds = new Set(
      ingest.results
        .filter((r) => r.status === 'applied' || r.status === 'duplicate')
        .map((r) => r.eventId),
    );

    let lastSeqAccepted = 0;
    for (const event of events) {
      if (acceptedEventIds.has(event.event_id)) {
        lastSeqAccepted = Math.max(lastSeqAccepted, event.seq);
      }
    }

    return {
      ack: { last_seq_accepted: lastSeqAccepted },
      cursor: changes.nextCursor,
      events: changes.changes,
      results: ingest.results,
      serverTime: changes.serverTime,
      serverCursorAfterApply: ingest.serverCursorAfterApply,
      canPullSnapshots: ingest.canPullSnapshots,
    };
  }

  private async ingestSingleEvent(params: {
    businessId: string;
    deviceId: string;
    event: SyncEventDto;
    userRole: string;
    userId: string;
  }): Promise<SyncEventResult> {
    const { businessId, deviceId, event, userRole, userId } = params;

    if (!event.event_id || !event.event_type || !event.created_at) {
      return {
        eventId: event.event_id || '',
        status: 'rejected',
        errorCode: 'INVALID_EVENT',
        message: 'event_id, event_type and created_at are required',
      };
    }

    if (event.business_id !== businessId || event.device_id !== deviceId) {
      return {
        eventId: event.event_id,
        status: 'rejected',
        errorCode: 'SCOPE_MISMATCH',
        message: 'Event business/device scope mismatch',
      };
    }

    const existing = await this.eventLogRepo.findOne({
      where: { event_id: event.event_id },
    });
    if (existing) {
      return {
        eventId: event.event_id,
        status: 'duplicate',
      };
    }

    let payloadObj: any;
    try {
      payloadObj = this.parsePayload(event.payload_json);
    } catch (err: any) {
      return {
        eventId: event.event_id,
        status: 'rejected',
        errorCode: 'MALFORMED_PAYLOAD',
        message: err?.message || 'Invalid payload JSON format',
        stackTrace: err?.stack ? String(err.stack).substring(0, 5000) : undefined,
      };
    }

    const conflict = await this.detectConflict(
      businessId,
      event.event_type,
      payloadObj,
    );

    if (conflict) {
      return {
        eventId: event.event_id,
        status: 'conflict',
        errorCode: 'CONFLICT',
        message: 'Conflicting server edits detected',
        conflict,
      };
    }

    try {
      await this.applyServerSideMutations(businessId, event.event_type, payloadObj, userRole, userId);
    } catch (err: any) {
      return {
        eventId: event.event_id,
        status: 'rejected',
        errorCode:
          err?.name === 'ForbiddenException' ? 'FORBIDDEN'
          : err?.name === 'InsufficientStockError' ? 'INSUFFICIENT_STOCK'
          : 'REJECTED',
        message: err?.message || 'Event rejected',
        stackTrace: err?.stack ? String(err.stack).substring(0, 5000) : undefined,
      };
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

    const saved = await this.eventLogRepo.save(entry);
    await this.captureTombstoneIfNeeded(
      businessId,
      event.event_type,
      payloadObj,
      saved.server_seq,
      saved.created_at,
    );
    return {
      eventId: event.event_id,
      status: 'applied',
    };
  }

  private async ensureDeviceAccess(
    businessId: string,
    deviceId: string,
    userBusinessId: string,
    userId: string,
  ): Promise<void> {
    if (businessId !== userBusinessId) {
      this.logger.warn(`Business mismatch: request=${businessId}, jwt=${userBusinessId}, device=${deviceId}, user=${userId}`);
      throw new ForbiddenException(`Business mismatch`);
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
  }

  private parsePayload(payload: any): any {
    if (typeof payload !== 'string') return payload ?? {};
    try {
      return JSON.parse(payload);
    } catch (err: any) {
      // Log malformed payload for debugging
      this.logger.error(
        `Malformed JSON in payload_json: ${String(payload).substring(0, 200)}`,
        {
          errorType: 'MALFORMED_PAYLOAD_JSON',
          parseError: err?.message,
          payloadPreview: String(payload).substring(0, 100),
        },
      );
      throw new Error('Invalid JSON in payload_json field');
    }
  }

  private async detectConflict(
    businessId: string,
    eventType: string,
    payload: any,
  ): Promise<SyncEventResult['conflict'] | null> {
    const spec = this.getConflictSpec(eventType, payload);
    if (!spec) return null;

    if (spec.forceAllowed && payload?.force === true) {
      return null;
    }

    const latest = await this.eventLogRepo
      .createQueryBuilder('e')
      .where('e.business_id = :businessId', { businessId })
      .andWhere('e.event_type IN (:...eventTypes)', { eventTypes: spec.eventTypes })
      .andWhere(`(e.payload_json ->> '${spec.entityField}') = :entityId`, { entityId: spec.entityId })
      .orderBy('e.server_seq', 'DESC')
      .limit(1)
      .getOne();

    if (!latest) return null;

    const serverPayload = latest.payload_json as any;
    const serverUpdatedAt = this.extractPayloadTimestamp(latest.event_type, serverPayload) || latest.created_at?.toISOString() || null;
    if (!serverUpdatedAt || !this.isTimestampAfter(serverUpdatedAt, spec.clientLastSeenAt)) {
      return null;
    }

    return {
      entityType: spec.entityType,
      entityId: spec.entityId,
      serverSnapshot: {
        eventId: latest.event_id,
        eventType: latest.event_type,
        updatedAt: serverUpdatedAt,
        payload: serverPayload,
      },
    };
  }

  private getConflictSpec(eventType: string, payload: any): ConflictSpec | null {
    const clientLastSeenAt = this.extractClientLastSeenAt(payload);
    if (!clientLastSeenAt) return null;

    if (eventType === 'PRODUCT_UPDATED') {
      const entityId = String(payload?.product_id || '').trim();
      if (!entityId) return null;
      return {
        entityType: 'product',
        entityId,
        entityField: 'product_id',
        eventTypes: ['PRODUCT_CREATED', 'PRODUCT_UPDATED', 'PRODUCT_VARIANT_UPDATED'],
        clientLastSeenAt,
        forceAllowed: true,
      };
    }

    if (eventType === 'INVENTORY_MOVEMENT_CREATED') {
      const entityId = String(payload?.product_id || '').trim();
      if (!entityId) return null;
      return {
        entityType: 'inventory',
        entityId,
        entityField: 'product_id',
        eventTypes: [
          'INVENTORY_MOVEMENT_CREATED',
          'PRODUCT_VARIANT_UPDATED',
          'INVENTORY_RESET_ALL',
          'INVENTORY_RESET_APPLIED',
        ],
        clientLastSeenAt,
        forceAllowed: true,
      };
    }

    if (eventType === 'CUSTOMER_UPDATED') {
      const entityId = String(payload?.customer_id || '').trim();
      if (!entityId) return null;
      return {
        entityType: 'customer',
        entityId,
        entityField: 'customer_id',
        eventTypes: ['CUSTOMER_CREATED', 'CUSTOMER_UPDATED', 'CUSTOMER_BLOCKED', 'PAYMENT_RECORDED'],
        clientLastSeenAt,
        forceAllowed: true,
      };
    }

    if (eventType === 'PRODUCT_VARIANT_UPDATED') {
      const entityId = String(payload?.variant_id || '').trim();
      if (!entityId) return null;
      return {
        entityType: 'variant',
        entityId,
        entityField: 'variant_id',
        // Keyed on variant_id (not product_id) so two devices editing different
        // variants of the same product don't falsely conflict. INVENTORY_MOVEMENT_CREATED
        // is deliberately excluded — variant quantity is never accepted from this event
        // type (see applyProductVariantUpdated), so only price/label/active-state matter here.
        eventTypes: ['PRODUCT_VARIANT_CREATED', 'PRODUCT_VARIANT_UPDATED'],
        clientLastSeenAt,
        forceAllowed: true,
      };
    }

    return null;
  }

  /**
   * Extract client's last-seen timestamp for conflict detection.
   * Standard field: client_last_seen_at
   * Falls back to legacy fields for backward compatibility.
   * Logs warning when standard field is missing to encourage client updates.
   */
  private extractClientLastSeenAt(payload: any): string | null {
    // Primary standard field
    const primary = this.normalizeIso(payload?.client_last_seen_at);
    if (primary) return primary;

    // Warn on missing standard field for mutating events
    if (payload && !payload.client_last_seen_at) {
      this.logger.warn(
        `Missing client_last_seen_at field in payload. Event may use legacy field. Payload keys: ${Object.keys(payload).join(', ')}`
      );
    }

    // Legacy fallback fields (for backward compatibility)
    const legacyCandidates = [
      payload?.client_last_seen_updated_at,
      payload?.base_updated_at,
      payload?.base_version_updated_at,
      payload?.updated_at,
      payload?.created_at,
    ];

    for (const candidate of legacyCandidates) {
      const parsed = this.normalizeIso(candidate);
      if (parsed) {
        this.logger.debug(`Using legacy timestamp field for conflict detection: ${parsed}`);
        return parsed;
      }
    }

    return null;
  }

  private extractPayloadTimestamp(eventType: string, payload: any): string | null {
    const byType: Record<string, Array<string>> = {
      PRODUCT_CREATED: ['created_at', 'updated_at'],
      PRODUCT_UPDATED: ['updated_at', 'created_at'],
      PRODUCT_VARIANT_UPDATED: ['updated_at', 'created_at'],
      INVENTORY_MOVEMENT_CREATED: ['created_at', 'updated_at'],
      INVENTORY_RESET_ALL: ['reset_at', 'created_at'],
      INVENTORY_RESET_APPLIED: ['reset_at', 'created_at'],
      CUSTOMER_CREATED: ['created_at', 'updated_at'],
      CUSTOMER_UPDATED: ['updated_at', 'created_at'],
      CUSTOMER_BLOCKED: ['updated_at', 'created_at'],
      PAYMENT_RECORDED: ['created_at'],
    };

    const keys = byType[eventType] || ['updated_at', 'created_at'];
    for (const key of keys) {
      const parsed = this.normalizeIso(payload?.[key]);
      if (parsed) return parsed;
    }
    return null;
  }

  private normalizeIso(value: unknown): string | null {
    if (!value || typeof value !== 'string') return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString();
  }

  private isTimestampAfter(a: string, b: string): boolean {
    const aMs = new Date(a).getTime();
    const bMs = new Date(b).getTime();
    if (!Number.isFinite(aMs) || !Number.isFinite(bMs)) return false;
    return aMs > bMs;
  }

  private async captureTombstoneIfNeeded(
    businessId: string,
    eventType: string,
    payload: any,
    serverSeq: string,
    createdAt: Date,
  ): Promise<void> {
    const mapping: Record<
      string,
      { domain: string; entityType: string; entityId: string | null }
    > = {
      PRODUCT_DELETED: {
        domain: 'catalog',
        entityType: 'product',
        entityId: payload?.product_id ? String(payload.product_id) : null,
      },
      PRODUCT_VARIANT_DELETED: {
        domain: 'catalog',
        entityType: 'variant',
        entityId: payload?.variant_id ? String(payload.variant_id) : null,
      },
      SET_DELETED: {
        domain: 'catalog',
        entityType: 'set',
        entityId: payload?.set_id ? String(payload.set_id) : null,
      },
      ENGINE_TYPE_DELETED: {
        domain: 'catalog',
        entityType: 'engine_type',
        entityId: payload?.engine_type_id ? String(payload.engine_type_id) : null,
      },
      CUSTOMER_DELETED: {
        domain: 'customers',
        entityType: 'customer',
        entityId: payload?.customer_id ? String(payload.customer_id) : null,
      },
      SALE_DELETED: {
        domain: 'sales',
        entityType: 'sale',
        entityId: payload?.sale_id ? String(payload.sale_id) : null,
      },
      PAYMENT_DELETED: {
        domain: 'payments',
        entityType: 'payment',
        entityId: payload?.payment_id ? String(payload.payment_id) : null,
      },
      BUSINESS_DELETED: {
        domain: 'settings',
        entityType: 'business',
        entityId: payload?.business_id ? String(payload.business_id) : null,
      },
      USER_DELETED: {
        domain: 'settings',
        entityType: 'user',
        entityId: payload?.user_id ? String(payload.user_id) : null,
      },
    };

    const record = mapping[eventType];
    if (!record?.entityId) return;

    const existing = await this.tombstoneRepo.findOne({
      where: {
        business_id: businessId,
        domain: record.domain,
        entity_type: record.entityType,
        entity_id: record.entityId,
      },
    });

    if (existing) {
      existing.deleted_at = createdAt;
      existing.server_seq = serverSeq;
      await this.tombstoneRepo.save(existing);
      return;
    }

    await this.tombstoneRepo.save(
      this.tombstoneRepo.create({
        business_id: businessId,
        domain: record.domain,
        entity_type: record.entityType,
        entity_id: record.entityId,
        deleted_at: createdAt,
        server_seq: serverSeq,
      }),
    );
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

    if (eventType === 'INVENTORY_MOVEMENT_CREATED') {
      const qtyDelta = Number(payload?.qty_delta ?? 0);
      const productId = String(payload?.product_id || '').trim();
      const variantId = payload?.variant_id ? String(payload.variant_id).trim() : null;

      // Only validate negative movements (sales/removals) — additions always allowed
      if (qtyDelta < 0 && productId) {
        const business = await this.businessRepo.findOne({ where: { id: businessId } });
        const allowOversell = business?.allow_oversell === true;

        // Businesses that have explicitly enabled oversell intentionally allow stock
        // to go negative (matches the client's own gate in NewSalePage/NewSaleScreen) —
        // only businesses with oversell disabled should have this rejected.
        if (!allowOversell) {
          const currentStock = await this.computeCurrentStock(businessId, productId, variantId);
          if (currentStock + qtyDelta < 0) {
            throw new InsufficientStockError(
              `Insufficient stock: current=${currentStock}, requested=${qtyDelta}. Event rejected to prevent negative inventory.`,
            );
          }
        }
      }
      return;
    }

    if (eventType === 'USER_UPDATED') {
      const targetUserId = String(payload?.user_id || '').trim();
      if (!targetUserId) return;

      // Users may only update their own profile
      if (targetUserId !== userId) {
        throw new ForbiddenException('You can only update your own profile');
      }

      const updates: Record<string, any> = {};
      if (payload?.full_name) updates.full_name = String(payload.full_name).trim();
      if (payload?.email !== undefined) updates.email = payload.email ? String(payload.email).trim() : null;
      if (payload?.phone !== undefined) updates.phone = payload.phone ? String(payload.phone).trim() : null;

      if (Object.keys(updates).length > 0) {
        await this.userRepo.update({ id: targetUserId, business_id: businessId }, updates);
      }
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

  /**
   * Compute current stock for a product/variant from the event log.
   * Accounts for INVENTORY_RESET_ALL (zeroes stock) + subsequent movements.
   */
  private async computeCurrentStock(businessId: string, productId: string, variantId: string | null): Promise<number> {
    const rows: Array<{ current_stock: string }> = await this.eventLogRepo.manager.query(
      `
      WITH last_reset AS (
        SELECT COALESCE(MAX(created_at), '1970-01-01'::timestamptz) AS reset_at
        FROM event_log
        WHERE business_id = $1 AND event_type = 'INVENTORY_RESET_ALL'
      ),
      movement_sum AS (
        SELECT COALESCE(SUM((payload_json->>'qty_delta')::numeric), 0) AS total
        FROM event_log, last_reset
        WHERE business_id = $1
          AND event_type = 'INVENTORY_MOVEMENT_CREATED'
          AND payload_json->>'product_id' = $2
          AND (
            ($3::text IS NULL AND (payload_json->>'variant_id' IS NULL OR payload_json->>'variant_id' = ''))
            OR payload_json->>'variant_id' = $3
          )
          AND created_at > last_reset.reset_at
      ),
      reset_applied_sum AS (
        SELECT COALESCE(SUM((m->>'qty_delta')::numeric), 0) AS total
        FROM event_log, last_reset,
          jsonb_array_elements(payload_json->'movements') AS m
        WHERE business_id = $1
          AND event_type = 'INVENTORY_RESET_APPLIED'
          AND m->>'product_id' = $2
          AND (
            ($3::text IS NULL AND (m->>'variant_id' IS NULL OR m->>'variant_id' = ''))
            OR m->>'variant_id' = $3
          )
          AND created_at > last_reset.reset_at
      )
      SELECT (movement_sum.total + reset_applied_sum.total) AS current_stock
      FROM movement_sum, reset_applied_sum
      `,
      [businessId, productId, variantId],
    );

    return rows.length > 0 ? Number(rows[0].current_stock) : 0;
  }
}
