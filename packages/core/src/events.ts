import {
  SyncEventType,
  SyncEvent,
  SaleCreatedPayload,
  SaleCreatedItem,
  InventoryMovementCreatedPayload,
  InventoryMovementReason,
  ProductCreatedPayload,
  ProductUpdatedPayload,
  EngineTypeCreatedPayload,
  EngineTypeUpdatedPayload,
  EngineTypeDeactivatedPayload,
  SetCreatedPayload,
  SetUpdatedPayload,
  SetEventItem,
} from '@autostock/schema';

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function nowISO(): string {
  return new Date().toISOString();
}

function buildEvent(
  businessId: string,
  deviceId: string,
  seq: number,
  eventType: SyncEventType,
  payload: unknown
): SyncEvent {
  return {
    event_id: generateUUID(),
    business_id: businessId,
    device_id: deviceId,
    seq,
    event_type: eventType,
    payload_json: JSON.stringify(payload),
    created_at: nowISO(),
  };
}

// ============================================
// Event Builders
// ============================================

export function buildSaleCreatedEvent(
  businessId: string,
  deviceId: string,
  seq: number,
  payload: SaleCreatedPayload
): SyncEvent {
  return buildEvent(businessId, deviceId, seq, 'SALE_CREATED', payload);
}

export function buildInventoryMovementEvent(
  businessId: string,
  deviceId: string,
  seq: number,
  payload: InventoryMovementCreatedPayload
): SyncEvent {
  return buildEvent(businessId, deviceId, seq, 'INVENTORY_MOVEMENT_CREATED', payload);
}

export function buildProductCreatedEvent(
  businessId: string,
  deviceId: string,
  seq: number,
  payload: ProductCreatedPayload
): SyncEvent {
  return buildEvent(businessId, deviceId, seq, 'PRODUCT_CREATED', payload);
}

export function buildProductUpdatedEvent(
  businessId: string,
  deviceId: string,
  seq: number,
  payload: ProductUpdatedPayload
): SyncEvent {
  return buildEvent(businessId, deviceId, seq, 'PRODUCT_UPDATED', payload);
}

export function buildEngineTypeCreatedEvent(
  businessId: string,
  deviceId: string,
  seq: number,
  payload: EngineTypeCreatedPayload
): SyncEvent {
  return buildEvent(businessId, deviceId, seq, 'ENGINE_TYPE_CREATED', payload);
}

export function buildEngineTypeUpdatedEvent(
  businessId: string,
  deviceId: string,
  seq: number,
  payload: EngineTypeUpdatedPayload
): SyncEvent {
  return buildEvent(businessId, deviceId, seq, 'ENGINE_TYPE_UPDATED', payload);
}

export function buildEngineTypeDeactivatedEvent(
  businessId: string,
  deviceId: string,
  seq: number,
  payload: EngineTypeDeactivatedPayload
): SyncEvent {
  return buildEvent(businessId, deviceId, seq, 'ENGINE_TYPE_DEACTIVATED', payload);
}

export function buildSetCreatedEvent(
  businessId: string,
  deviceId: string,
  seq: number,
  payload: SetCreatedPayload
): SyncEvent {
  return buildEvent(businessId, deviceId, seq, 'SET_CREATED', payload);
}

export function buildSetUpdatedEvent(
  businessId: string,
  deviceId: string,
  seq: number,
  payload: SetUpdatedPayload
): SyncEvent {
  return buildEvent(businessId, deviceId, seq, 'SET_UPDATED', payload);
}
