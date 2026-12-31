import {
  ActiveRouteStop,
  CustodyParcel,
  MerchantReturnBatch,
  MerchantReturnGroup,
  MerchantReturnGroupItem,
  MerchantReturnHandoffStatus,
  ShipmentTask,
} from '../types/courier';
import { isValidCoordPair } from './dispatchAdapters';

function normalizeKey(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .replace(/^#/, '')
    .replace(/-R$/i, '')
    .toUpperCase();
}

function isConfirmedStatusText(rawStatus?: string): boolean {
  const s = String(rawStatus ?? '').trim().toLowerCase();
  if (!s) return false;
  return (
    s === 'delivered_to_merchant' ||
    s === 'handed_over_to_merchant' ||
    s === 'merchant_confirmed' ||
    s === 'returned_to_merchant' ||
    s === 'completed' ||
    s === 'settled' ||
    s === 'cancelled' ||
    s === 'canceled' ||
    s === 'closed'
  );
}

function isPendingMerchantConfirmText(rawStatus?: string, rawLabel?: string): boolean {
  const combined = `${rawStatus ?? ''} ${rawLabel ?? ''}`.toLowerCase();
  return (
    combined.includes('awaiting_merchant') ||
    combined.includes('pending_merchant') ||
    combined.includes('pending_confirm') ||
    combined.includes('return_requested') ||
    combined.includes('handoff_requested') ||
    combined.includes('بانتظار تأكيد التاجر') ||
    combined.includes('انتظار تأكيد')
  );
}

function detectReturnTypeFromStatus(
  rawStatus?: string,
  rawLabel?: string
): 'full_return' | 'partial_return' | null {
  const s = `${rawStatus ?? ''} ${rawLabel ?? ''}`.toLowerCase();
  if (
    s.includes('partial_return') ||
    s.includes('partial_delivered') ||
    s.includes('partial_delivery') ||
    s.includes('مرتجع جزئي') ||
    s.includes('تسليم جزئي')
  ) {
    return 'partial_return';
  }
  if (
    s.includes('full_return') ||
    s.includes('rejected') ||
    s.includes('refused') ||
    s.includes('return') ||
    s.includes('مرتجع كلي') ||
    s.includes('رفض')
  ) {
    return 'full_return';
  }
  return null;
}

interface MerchantMeta {
  merchantId?: string;
  merchantName?: string;
  merchantPhone?: string;
  merchantAddress?: string;
  lat: number | null;
  lng: number | null;
  customerName?: string;
}

export function isItemKeyInPendingSet(
  item: { shipmentId?: string; trackingNumber?: string; batchId?: string; key?: string },
  pendingKeys: Set<string>
): boolean {
  if (pendingKeys.size === 0) return false;
  const candidates = [
    item.key ? normalizeKey(item.key) : '',
    item.trackingNumber ? normalizeKey(item.trackingNumber) : '',
    item.shipmentId ? `ID:${String(item.shipmentId).trim()}` : '',
    item.batchId ? `BATCH:${String(item.batchId).trim()}` : '',
  ].filter(Boolean);
  return candidates.some((c) => pendingKeys.has(c));
}

export function resolvePositiveShipmentId(
  item: { shipmentId?: string | number | null; id?: string | number | null } | null | undefined
): number | null {
  if (!item) return null;
  const candidates = [item.shipmentId, item.id];
  for (const raw of candidates) {
    if (raw === undefined || raw === null) continue;
    const str = String(raw).trim();
    if (!str || /^(ret|stop|order|batch)-/i.test(str)) continue;
    if (!/^\d+$/.test(str)) continue;
    const num = Number(str);
    if (Number.isInteger(num) && num > 0) return num;
  }
  return null;
}

export function getMerchantReturnItemPendingKeys(item: MerchantReturnGroupItem): string[] {
  const keys = new Set<string>();
  const normalizedItemKey = normalizeKey(item.key);
  if (normalizedItemKey) keys.add(normalizedItemKey);
  const tr = normalizeKey(item.trackingNumber);
  if (tr) keys.add(tr);
  const validId = resolvePositiveShipmentId(item);
  if (validId !== null) {
    keys.add(`ID:${validId}`);
  } else if (item.shipmentId) {
    const sid = String(item.shipmentId).trim();
    if (sid && !/^(ret|stop|order)-/i.test(sid)) keys.add(`ID:${sid}`);
  }
  return Array.from(keys);
}

export function getMerchantReturnGroupPendingKeys(group: MerchantReturnGroup): string[] {
  const keys = new Set<string>();
  group.items.forEach((item) => {
    getMerchantReturnItemPendingKeys(item).forEach((k) => keys.add(k));
  });
  return Array.from(keys);
}

/**
 * Builds merchant-grouped full/partial return shipments still in courier custody
 * for single_map mode ONLY. Combines return batches, custody parcels, returned tasks,
 * and completed-as-return route stops without dropping any item awaiting merchant confirmation.
 */
export function buildMerchantReturnGroups(params: {
  merchantReturnBatches: MerchantReturnBatch[];
  custodyParcels: CustodyParcel[];
  tasks: ShipmentTask[];
  routeStops: ActiveRouteStop[];
  pendingConfirmKeys: Set<string>;
}): MerchantReturnGroup[] {
  const { merchantReturnBatches, custodyParcels, tasks, routeStops, pendingConfirmKeys } = params;

  // Build metadata lookup across all sources so merchant name/phone/GPS always enrich custody parcels
  const metaByTracking = new Map<string, MerchantMeta>();
  const metaByShipmentId = new Map<string, MerchantMeta>();

  const registerMeta = (
    tracking: string | undefined,
    shipmentId: string | undefined,
    meta: Partial<MerchantMeta>
  ) => {
    const mergeInto = (existing?: MerchantMeta): MerchantMeta => ({
      merchantId: existing?.merchantId || meta.merchantId,
      merchantName: existing?.merchantName || meta.merchantName,
      merchantPhone: existing?.merchantPhone || meta.merchantPhone,
      merchantAddress: existing?.merchantAddress || meta.merchantAddress,
      lat: isValidCoordPair(existing?.lat, existing?.lng)
        ? existing!.lat
        : isValidCoordPair(meta.lat, meta.lng)
          ? meta.lat!
          : null,
      lng: isValidCoordPair(existing?.lat, existing?.lng)
        ? existing!.lng
        : isValidCoordPair(meta.lat, meta.lng)
          ? meta.lng!
          : null,
      customerName: existing?.customerName || meta.customerName,
    });

    const tKey = normalizeKey(tracking);
    if (tKey) metaByTracking.set(tKey, mergeInto(metaByTracking.get(tKey)));
    if (shipmentId) {
      const sKey = String(shipmentId).trim();
      if (sKey) metaByShipmentId.set(sKey, mergeInto(metaByShipmentId.get(sKey)));
    }
  };

  routeStops.forEach((s) => {
    registerMeta(s.trackingNumber, s.shipmentId, {
      merchantName: s.merchantName || undefined,
      merchantPhone: s.merchantPhone || undefined,
      merchantAddress: s.merchantAddress || undefined,
      lat: s.merchantLat ?? null,
      lng: s.merchantLng ?? null,
      customerName: s.customerName || undefined,
    });
  });

  tasks.forEach((t) => {
    registerMeta(t.trackingNumber, t.id, {
      merchantName: t.merchantName || undefined,
      merchantPhone: t.merchantPhone || undefined,
      merchantAddress: t.merchantAddress || undefined,
      lat: t.merchantLat ?? null,
      lng: t.merchantLng ?? null,
      customerName: t.customerName || undefined,
    });
  });

  merchantReturnBatches.forEach((b) => {
    b.shipments.forEach((item) => {
      registerMeta(item.trackingNumber, item.id, {
        merchantId: b.merchantId,
        merchantName: b.merchantName || undefined,
        merchantPhone: b.merchantPhone || undefined,
        merchantAddress: b.address || undefined,
        lat: b.lat,
        lng: b.lng,
        customerName: item.recipientName,
      });
    });
  });

  custodyParcels.forEach((p) => {
    registerMeta(p.trackingNumber, p.shipmentId, {
      merchantId: p.merchantId,
      merchantName: p.merchantName || undefined,
      merchantPhone: p.merchantPhone || undefined,
      merchantAddress: p.merchantAddress || undefined,
      lat: p.merchantLat ?? null,
      lng: p.merchantLng ?? null,
    });
  });

  interface WorkingEntry {
    item: MerchantReturnGroupItem;
    merchantId?: string;
    merchantName?: string;
    merchantPhone?: string;
    merchantAddress?: string;
    lat: number | null;
    lng: number | null;
  }

  const deduped = new Map<string, WorkingEntry>();

  const upsertEntry = (candidate: {
    trackingNumber: string;
    shipmentId?: string;
    batchId?: string;
    returnType: 'full_return' | 'partial_return';
    pieces: number;
    customerName?: string;
    summary?: string;
    status?: string;
    statusLabel?: string;
    returnHandoffStatus?: MerchantReturnHandoffStatus;
    merchantId?: string;
    merchantName?: string;
    merchantPhone?: string;
    merchantAddress?: string;
    lat?: number | null;
    lng?: number | null;
  }) => {
    if (isConfirmedStatusText(candidate.status) || candidate.returnHandoffStatus === 'confirmed') {
      return;
    }

    const cleanTracking = String(candidate.trackingNumber || '').replace(/^#/, '').trim();
    const key =
      normalizeKey(cleanTracking) ||
      (candidate.shipmentId ? `ID:${String(candidate.shipmentId).trim()}` : '');
    if (!key) return;

    const metaFromTracking = metaByTracking.get(normalizeKey(cleanTracking));
    const metaFromId = candidate.shipmentId
      ? metaByShipmentId.get(String(candidate.shipmentId).trim())
      : undefined;

    const mergedMerchantName =
      candidate.merchantName || metaFromTracking?.merchantName || metaFromId?.merchantName;
    const mergedMerchantPhone =
      candidate.merchantPhone || metaFromTracking?.merchantPhone || metaFromId?.merchantPhone;
    const mergedMerchantAddress =
      candidate.merchantAddress ||
      metaFromTracking?.merchantAddress ||
      metaFromId?.merchantAddress;
    const mergedMerchantId =
      candidate.merchantId || metaFromTracking?.merchantId || metaFromId?.merchantId;

    let lat: number | null = null;
    let lng: number | null = null;
    if (isValidCoordPair(candidate.lat, candidate.lng)) {
      lat = candidate.lat!;
      lng = candidate.lng!;
    } else if (isValidCoordPair(metaFromTracking?.lat, metaFromTracking?.lng)) {
      lat = metaFromTracking!.lat!;
      lng = metaFromTracking!.lng!;
    } else if (isValidCoordPair(metaFromId?.lat, metaFromId?.lng)) {
      lat = metaFromId!.lat!;
      lng = metaFromId!.lng!;
    }

    const isPending =
      candidate.returnHandoffStatus === 'pending_merchant_confirm' ||
      isPendingMerchantConfirmText(candidate.status, candidate.statusLabel) ||
      isItemKeyInPendingSet(
        {
          key,
          trackingNumber: cleanTracking,
          shipmentId: candidate.shipmentId,
          batchId: candidate.batchId,
        },
        pendingConfirmKeys
      );

    const handoffStatus: MerchantReturnHandoffStatus = isPending
      ? 'pending_merchant_confirm'
      : 'in_custody';

    const existing = deduped.get(key);
    if (existing) {
      const nextStatus: MerchantReturnHandoffStatus =
        existing.item.returnHandoffStatus === 'pending_merchant_confirm' ||
        handoffStatus === 'pending_merchant_confirm'
          ? 'pending_merchant_confirm'
          : 'in_custody';
      existing.item = {
        ...existing.item,
        shipmentId: existing.item.shipmentId || candidate.shipmentId,
        batchId: existing.item.batchId || candidate.batchId,
        pieces: Math.max(existing.item.pieces, candidate.pieces || 1),
        customerName:
          existing.item.customerName ||
          candidate.customerName ||
          metaFromTracking?.customerName ||
          metaFromId?.customerName,
        summary: existing.item.summary || candidate.summary,
        status: existing.item.status || candidate.status,
        statusLabel: existing.item.statusLabel || candidate.statusLabel,
        returnType:
          existing.item.returnType === 'partial_return' || candidate.returnType === 'partial_return'
            ? 'partial_return'
            : 'full_return',
        returnHandoffStatus: nextStatus,
      };
      existing.merchantId = existing.merchantId || mergedMerchantId;
      existing.merchantName = existing.merchantName || mergedMerchantName;
      existing.merchantPhone = existing.merchantPhone || mergedMerchantPhone;
      existing.merchantAddress = existing.merchantAddress || mergedMerchantAddress;
      if (!isValidCoordPair(existing.lat, existing.lng) && isValidCoordPair(lat, lng)) {
        existing.lat = lat;
        existing.lng = lng;
      }
      return;
    }

    deduped.set(key, {
      item: {
        key,
        shipmentId: candidate.shipmentId,
        batchId: candidate.batchId,
        trackingNumber: cleanTracking.replace(/-R$/i, ''),
        returnType: candidate.returnType,
        pieces: Math.max(1, candidate.pieces || 1),
        customerName:
          candidate.customerName ||
          metaFromTracking?.customerName ||
          metaFromId?.customerName,
        summary: candidate.summary,
        status: candidate.status,
        statusLabel: candidate.statusLabel,
        returnHandoffStatus: handoffStatus,
      },
      merchantId: mergedMerchantId,
      merchantName: mergedMerchantName,
      merchantPhone: mergedMerchantPhone,
      merchantAddress: mergedMerchantAddress,
      lat,
      lng,
    });
  };

  // 1. Explicit merchant return batches
  merchantReturnBatches.forEach((batch) => {
    const batchHandoff = batch.awaitingMerchantConfirm
      ? 'pending_merchant_confirm'
      : batch.returnHandoffStatus;
    if (batch.shipments.length === 0) {
      upsertEntry({
        trackingNumber: batch.batchCode,
        batchId: batch.batchId,
        returnType: 'full_return',
        pieces: batch.totalPieces || batch.shipmentsCount || 1,
        summary: batch.notes,
        status: batch.status,
        statusLabel: batch.statusLabel,
        returnHandoffStatus: batchHandoff,
        merchantId: batch.merchantId,
        merchantName: batch.merchantName,
        merchantPhone: batch.merchantPhone,
        merchantAddress: batch.address,
        lat: batch.lat,
        lng: batch.lng,
      });
      return;
    }

    batch.shipments.forEach((s) => {
      const detected =
        detectReturnTypeFromStatus(s.status, s.notes) ||
        detectReturnTypeFromStatus(batch.status, batch.statusLabel) ||
        'full_return';
      upsertEntry({
        trackingNumber: s.trackingNumber,
        shipmentId: s.id,
        batchId: batch.batchId,
        returnType: detected,
        pieces: s.pieces || 1,
        customerName: s.recipientName,
        summary: s.itemsSummary || s.notes,
        status: s.status || batch.status,
        statusLabel: batch.statusLabel,
        returnHandoffStatus: batchHandoff,
        merchantId: batch.merchantId,
        merchantName: batch.merchantName,
        merchantPhone: batch.merchantPhone,
        merchantAddress: batch.address,
        lat: batch.lat,
        lng: batch.lng,
      });
    });
  });

  // 2. Custody full_return / partial_return parcels
  custodyParcels.forEach((p) => {
    if (p.type !== 'full_return' && p.type !== 'partial_return') return;
    upsertEntry({
      trackingNumber: p.trackingNumber,
      shipmentId: p.shipmentId || (p.id && !/^ret-/i.test(p.id) ? p.id : undefined),
      returnType: p.type,
      pieces: p.pieces || 1,
      summary: p.summaryAr || p.summaryEn,
      status: p.status,
      statusLabel: p.statusLabel,
      returnHandoffStatus: p.awaitingMerchantConfirm
        ? 'pending_merchant_confirm'
        : p.returnHandoffStatus,
      merchantId: p.merchantId,
      merchantName: p.merchantName,
      merchantPhone: p.merchantPhone,
      merchantAddress: p.merchantAddress,
      lat: p.merchantLat ?? null,
      lng: p.merchantLng ?? null,
    });
  });

  // 3. Returned tasks still reported by tasks.php (excluding postponed)
  tasks.forEach((t) => {
    const rawStatus = String(t.status ?? '').toLowerCase();
    if (rawStatus.includes('postpon')) return;
    const isReturnCategory = t.category === 'returns';
    const detected = detectReturnTypeFromStatus(t.status, t.statusLabel);
    if (!isReturnCategory && !detected) return;
    if (!detected) return;
    upsertEntry({
      trackingNumber: t.trackingNumber,
      shipmentId: t.id,
      returnType: detected,
      pieces: t.itemsCount || 1,
      customerName: t.customerName,
      summary: t.itemsSummary || t.notes,
      status: t.status,
      statusLabel: t.statusLabel,
      merchantName: t.merchantName,
      merchantPhone: t.merchantPhone,
      merchantAddress: t.merchantAddress,
      lat: t.merchantLat ?? null,
      lng: t.merchantLng ?? null,
    });
  });

  // 4. Route stops completed as full_return / partial_return / rejected
  routeStops.forEach((s) => {
    if (!s.isCompleted) return;
    const rawStatus = String(s.status ?? '').toLowerCase();
    if (rawStatus.includes('postpon')) return;
    const detected = detectReturnTypeFromStatus(s.status, s.statusLabel);
    if (!detected) return;
    upsertEntry({
      trackingNumber: s.trackingNumber,
      shipmentId: s.shipmentId,
      returnType: detected,
      pieces: s.itemsCount || 1,
      customerName: s.customerName,
      summary: s.itemsSummary || s.notes,
      status: s.status,
      statusLabel: s.statusLabel,
      merchantName: s.merchantName,
      merchantPhone: s.merchantPhone,
      merchantAddress: s.merchantAddress,
      lat: s.merchantLat ?? null,
      lng: s.merchantLng ?? null,
    });
  });

  // Group by merchant
  const groupsMap = new Map<string, MerchantReturnGroup>();

  deduped.forEach(({ item, merchantId, merchantName, merchantPhone, merchantAddress, lat, lng }) => {
    const cleanName = String(merchantName || '').trim();
    const fallbackName = cleanName || 'تاجر غير محدد';
    const groupKey = merchantId
      ? `merchant-id:${merchantId}`
      : `merchant-name:${fallbackName.toLowerCase()}`;

    const existing = groupsMap.get(groupKey);
    if (existing) {
      existing.items.push(item);
      existing.totalPieces += item.pieces || 1;
      if (item.batchId && !existing.batchIds.includes(item.batchId)) {
        existing.batchIds.push(item.batchId);
      }
      if (!existing.merchantPhone && merchantPhone) existing.merchantPhone = merchantPhone;
      if (!existing.merchantAddress && merchantAddress) existing.merchantAddress = merchantAddress;
      if (!isValidCoordPair(existing.lat, existing.lng) && isValidCoordPair(lat, lng)) {
        existing.lat = lat;
        existing.lng = lng;
      }
      return;
    }

    groupsMap.set(groupKey, {
      groupKey,
      merchantId,
      merchantName: fallbackName,
      merchantPhone,
      merchantAddress,
      lat: isValidCoordPair(lat, lng) ? lat : null,
      lng: isValidCoordPair(lat, lng) ? lng : null,
      batchIds: item.batchId ? [item.batchId] : [],
      items: [item],
      totalPieces: item.pieces || 1,
      allPendingConfirm: false,
      anyPendingConfirm: false,
    });
  });

  const groups = Array.from(groupsMap.values()).map((group) => {
    const pendingCount = group.items.filter(
      (i) => i.returnHandoffStatus === 'pending_merchant_confirm'
    ).length;
    return {
      ...group,
      allPendingConfirm: group.items.length > 0 && pendingCount === group.items.length,
      anyPendingConfirm: pendingCount > 0,
    };
  });

  // Show action-needed groups first, then pending merchant confirmation
  return groups.sort((a, b) => {
    if (a.allPendingConfirm !== b.allPendingConfirm) {
      return a.allPendingConfirm ? 1 : -1;
    }
    return a.merchantName.localeCompare(b.merchantName, 'ar');
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

function pickStr(...values: unknown[]): string {
  for (const val of values) {
    if (typeof val === 'string' && val.trim() !== '') return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return '';
}

function toNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function toOptNum(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function resolveServerHandoffStatus(record: AnyRecord): MerchantReturnHandoffStatus {
  const explicit = pickStr(
    record.handoff_status,
    record.return_handoff_status,
    record.merchant_confirm_status,
    record.return_status,
    record.confirmation_status
  ).toLowerCase();
  const statusText = pickStr(record.status, record.batch_status, record.shipment_status).toLowerCase();
  const labelText = pickStr(
    record.status_label,
    record.status_name_ar,
    record.status_ar,
    record.handoff_status_label
  ).toLowerCase();

  if (
    record.merchant_confirmed === true ||
    record.merchant_confirmed === 1 ||
    record.merchant_confirmed === '1' ||
    record.returned_to_merchant === true ||
    record.returned_to_merchant === 1 ||
    explicit === 'confirmed' ||
    explicit === 'merchant_confirmed' ||
    explicit === 'delivered_to_merchant' ||
    explicit === 'handed_over_to_merchant' ||
    isConfirmedStatusText(statusText)
  ) {
    return 'confirmed';
  }

  if (
    record.pending_merchant_confirm === true ||
    record.pending_merchant_confirm === 1 ||
    record.pending_merchant_confirm === '1' ||
    record.awaiting_merchant_confirm === true ||
    record.awaiting_merchant_confirm === 1 ||
    record.awaiting_merchant_confirm === '1' ||
    record.awaiting_merchant_confirmation === true ||
    record.awaiting_merchant_confirmation === 1 ||
    record.return_requested === true ||
    record.return_requested === 1 ||
    isPendingMerchantConfirmText(explicit || statusText, labelText)
  ) {
    return 'pending_merchant_confirm';
  }

  return 'in_custody';
}

function extractMerchantFields(obj: AnyRecord): {
  merchantId?: string;
  merchantName: string;
  merchantPhone?: string;
  merchantAddress?: string;
  lat: number | null;
  lng: number | null;
} {
  const m = obj.merchant && typeof obj.merchant === 'object' ? (obj.merchant as AnyRecord) : {};
  const c = obj.coords && typeof obj.coords === 'object' ? (obj.coords as AnyRecord) : {};
  const mc = m.coords && typeof m.coords === 'object' ? (m.coords as AnyRecord) : {};

  const merchantId =
    pickStr(obj.merchant_id, obj.store_id, obj.sender_id, m.id, m.merchant_id) || undefined;
  const merchantName =
    pickStr(
      obj.merchant_name,
      obj.store_name,
      obj.shop_name,
      obj.business_name,
      obj.sender_name,
      m.name,
      m.store_name,
      m.company_name
    ) || 'تاجر غير محدد';
  const merchantPhone =
    pickStr(
      obj.merchant_phone,
      obj.store_phone,
      obj.sender_phone,
      obj.pickup_phone,
      obj.contact_phone,
      obj.phone,
      obj.mobile,
      m.phone,
      m.mobile
    ) || undefined;
  const merchantAddress =
    pickStr(
      obj.merchant_address,
      obj.store_address,
      obj.return_address,
      obj.pickup_address,
      obj.sender_address,
      obj.address,
      m.address
    ) || undefined;

  const rawLat = toOptNum(
    obj.merchant_lat ??
      obj.store_lat ??
      obj.pickup_lat ??
      obj.sender_lat ??
      obj.lat ??
      obj.latitude ??
      m.lat ??
      m.latitude ??
      c.lat ??
      mc.lat
  );
  const rawLng = toOptNum(
    obj.merchant_lng ??
      obj.store_lng ??
      obj.pickup_lng ??
      obj.sender_lng ??
      obj.lng ??
      obj.lon ??
      obj.longitude ??
      m.lng ??
      m.lon ??
      m.longitude ??
      c.lng ??
      c.lon ??
      mc.lng ??
      mc.lon
  );

  return {
    merchantId,
    merchantName,
    merchantPhone,
    merchantAddress,
    lat: isValidCoordPair(rawLat, rawLng) ? rawLat : null,
    lng: isValidCoordPair(rawLat, rawLng) ? rawLng : null,
  };
}

function getNestedShipmentArray(group: AnyRecord): AnyRecord[] | null {
  const candidates = [
    group.shipments,
    group.returns,
    group.pending_returns,
    group.return_shipments,
    group.orders,
    group.waybills,
    group.items,
  ];
  for (const c of candidates) {
    if (Array.isArray(c)) return c.filter((x): x is AnyRecord => Boolean(x && typeof x === 'object'));
  }
  return null;
}

/**
 * Normalizes GET api/v1/courier/pending_returns.php into merchant-grouped returns.
 * Supports both merchant-grouped responses (merchants/groups/batches with nested shipments)
 * and flat lists of return shipments. Never drops items marked pending_merchant_confirm.
 */
export function normalizePendingReturnsResponse(raw: unknown): MerchantReturnGroup[] {
  if (!raw || typeof raw !== 'object') return [];
  const root = raw as AnyRecord;
  const data = root.data ?? root;

  const rawListCandidates: unknown[] = [
    Array.isArray(data) ? data : null,
    data?.merchants,
    data?.groups,
    data?.merchant_groups,
    data?.return_groups,
    data?.merchant_returns,
    data?.batches,
    data?.return_batches,
    data?.shipments,
    data?.pending_returns,
    data?.returns,
    data?.items,
    root.merchants,
    root.groups,
    root.merchant_returns,
    root.pending_returns,
    root.returns,
    root.shipments,
  ];

  const list = rawListCandidates.find((x): x is unknown[] => Array.isArray(x)) ?? [];
  if (list.length === 0) return [];

  const groupsMap = new Map<string, MerchantReturnGroup>();

  const pushToGroup = (
    merchant: ReturnType<typeof extractMerchantFields>,
    item: MerchantReturnGroupItem
  ) => {
    const groupKey = merchant.merchantId
      ? `merchant-id:${merchant.merchantId}`
      : `merchant-name:${merchant.merchantName.toLowerCase()}`;

    const existing = groupsMap.get(groupKey);
    if (existing) {
      if (existing.items.some((i) => i.key === item.key)) {
        existing.items = existing.items.map((i) =>
          i.key === item.key
            ? {
                ...i,
                returnHandoffStatus:
                  i.returnHandoffStatus === 'pending_merchant_confirm' ||
                  item.returnHandoffStatus === 'pending_merchant_confirm'
                    ? 'pending_merchant_confirm'
                    : 'in_custody',
                shipmentId:
                  resolvePositiveShipmentId(i) !== null
                    ? String(resolvePositiveShipmentId(i))
                    : resolvePositiveShipmentId(item) !== null
                      ? String(resolvePositiveShipmentId(item))
                      : i.shipmentId || item.shipmentId,
                batchId: i.batchId || item.batchId,
                pieces: Math.max(i.pieces, item.pieces),
              }
            : i
        );
      } else {
        existing.items.push(item);
        existing.totalPieces += item.pieces;
      }
      if (item.batchId && !existing.batchIds.includes(item.batchId)) {
        existing.batchIds.push(item.batchId);
      }
      if (!existing.merchantPhone && merchant.merchantPhone) {
        existing.merchantPhone = merchant.merchantPhone;
      }
      if (!existing.merchantAddress && merchant.merchantAddress) {
        existing.merchantAddress = merchant.merchantAddress;
      }
      if (!isValidCoordPair(existing.lat, existing.lng) && isValidCoordPair(merchant.lat, merchant.lng)) {
        existing.lat = merchant.lat;
        existing.lng = merchant.lng;
      }
      return;
    }

    groupsMap.set(groupKey, {
      groupKey,
      merchantId: merchant.merchantId,
      merchantName: merchant.merchantName,
      merchantPhone: merchant.merchantPhone,
      merchantAddress: merchant.merchantAddress,
      lat: merchant.lat,
      lng: merchant.lng,
      batchIds: item.batchId ? [item.batchId] : [],
      items: [item],
      totalPieces: item.pieces,
      allPendingConfirm: false,
      anyPendingConfirm: false,
    });
  };

  const buildItem = (
    entry: AnyRecord,
    idx: number,
    parentBatchId?: string,
    parentHandoff?: MerchantReturnHandoffStatus
  ): MerchantReturnGroupItem | null => {
    const handoffStatus =
      resolveServerHandoffStatus(entry) === 'confirmed'
        ? 'confirmed'
        : resolveServerHandoffStatus(entry) === 'pending_merchant_confirm' ||
            parentHandoff === 'pending_merchant_confirm'
          ? 'pending_merchant_confirm'
          : 'in_custody';

    if (handoffStatus === 'confirmed') return null;

    const nestedShipment =
      entry.shipment && typeof entry.shipment === 'object' ? (entry.shipment as AnyRecord) : null;
    const nestedOrder =
      entry.order && typeof entry.order === 'object' ? (entry.order as AnyRecord) : null;
    const rawShipmentIdCandidates = [
      entry.shipment_id,
      entry.shipmentId,
      nestedShipment?.shipment_id,
      nestedShipment?.id,
      entry.order_id,
      entry.orderId,
      nestedOrder?.id,
      entry.id,
    ];
    let shipmentId: string | undefined;
    for (const candidate of rawShipmentIdCandidates) {
      const parsed = resolvePositiveShipmentId({ shipmentId: candidate as string | number });
      if (parsed !== null) {
        shipmentId = String(parsed);
        break;
      }
    }
    if (!shipmentId) {
      shipmentId =
        pickStr(entry.shipment_id, entry.shipmentId, nestedShipment?.id, entry.order_id, entry.id) ||
        undefined;
    }
    const batchId =
      pickStr(entry.batch_id, entry.return_batch_id, parentBatchId) || undefined;
    const trackingNumber = pickStr(
      entry.tracking_number,
      entry.waybill_number,
      entry.waybill,
      entry.awb,
      entry.code,
      shipmentId ? `SH-${shipmentId}` : `RET-${idx + 1}`
    )
      .replace(/^#/, '')
      .replace(/-R$/i, '');

    const rawType = pickStr(
      entry.return_type,
      entry.type,
      entry.parcel_type,
      entry.outcome,
      entry.status,
      entry.status_label
    );
    const returnType: 'full_return' | 'partial_return' =
      detectReturnTypeFromStatus(rawType, pickStr(entry.reason, entry.status_label)) ===
      'partial_return'
        ? 'partial_return'
        : 'full_return';

    const pieces = Math.max(
      1,
      toNum(
        entry.returned_pieces ??
          entry.return_pieces ??
          entry.pieces ??
          entry.items_count ??
          entry.quantity,
        1
      )
    );

    const key = normalizeKey(trackingNumber) || (shipmentId ? `ID:${shipmentId}` : `IDX:${idx}`);

    return {
      key,
      shipmentId,
      batchId,
      trackingNumber,
      returnType,
      pieces,
      customerName:
        pickStr(entry.customer_name, entry.recipient_name, entry.receiver_name) || undefined,
      summary:
        pickStr(
          entry.items_summary,
          entry.return_reason,
          entry.reason,
          entry.notes,
          entry.description,
          entry.summary
        ) || undefined,
      status: pickStr(entry.status, entry.handoff_status, entry.return_handoff_status) || undefined,
      statusLabel:
        pickStr(entry.status_label, entry.status_name_ar, entry.status_ar) || undefined,
      returnHandoffStatus: handoffStatus,
    };
  };

  list.forEach((rawEntry, idx) => {
    if (!rawEntry || typeof rawEntry !== 'object') return;
    const entry = rawEntry as AnyRecord;
    const nested = getNestedShipmentArray(entry);
    const merchant = extractMerchantFields(entry);

    if (nested) {
      const parentHandoff = resolveServerHandoffStatus(entry);
      if (parentHandoff === 'confirmed') return;
      const parentBatchId = pickStr(entry.batch_id, entry.return_batch_id) || undefined;
      nested.forEach((sub, sIdx) => {
        const subMerchant = extractMerchantFields({
          ...sub,
          merchant_id: sub.merchant_id ?? merchant.merchantId,
          merchant_name: sub.merchant_name ?? merchant.merchantName,
          merchant_phone: sub.merchant_phone ?? merchant.merchantPhone,
          merchant_address: sub.merchant_address ?? merchant.merchantAddress,
          merchant_lat: sub.merchant_lat ?? merchant.lat,
          merchant_lng: sub.merchant_lng ?? merchant.lng,
        });
        const item = buildItem(sub, sIdx, parentBatchId, parentHandoff);
        if (item) pushToGroup(subMerchant, item);
      });
      return;
    }

    const item = buildItem(entry, idx);
    if (item) pushToGroup(merchant, item);
  });

  return Array.from(groupsMap.values())
    .map((group) => {
      const pendingCount = group.items.filter(
        (i) => i.returnHandoffStatus === 'pending_merchant_confirm'
      ).length;
      return {
        ...group,
        allPendingConfirm: group.items.length > 0 && pendingCount === group.items.length,
        anyPendingConfirm: pendingCount > 0,
      };
    })
    .sort((a, b) => {
      if (a.allPendingConfirm !== b.allPendingConfirm) {
        return a.allPendingConfirm ? 1 : -1;
      }
      return a.merchantName.localeCompare(b.merchantName, 'ar');
    });
}

/**
 * Overlays locally confirmed pending-request keys onto server groups so the
 * «بانتظار تأكيد التاجر» badge flips immediately after POST request_return_handoff.php.
 * Never adds items that the server no longer returns.
 */
export function applyPendingKeysToGroups(
  groups: MerchantReturnGroup[],
  pendingConfirmKeys: Set<string>
): MerchantReturnGroup[] {
  if (pendingConfirmKeys.size === 0) return groups;
  return groups
    .map((group) => {
      const items = group.items.map((item) => {
        if (item.returnHandoffStatus === 'pending_merchant_confirm') return item;
        if (isItemKeyInPendingSet(item, pendingConfirmKeys)) {
          return {
            ...item,
            returnHandoffStatus: 'pending_merchant_confirm' as const,
          };
        }
        return item;
      });
      const pendingCount = items.filter(
        (i) => i.returnHandoffStatus === 'pending_merchant_confirm'
      ).length;
      return {
        ...group,
        items,
        allPendingConfirm: items.length > 0 && pendingCount === items.length,
        anyPendingConfirm: pendingCount > 0,
      };
    })
    .sort((a, b) => {
      if (a.allPendingConfirm !== b.allPendingConfirm) {
        return a.allPendingConfirm ? 1 : -1;
      }
      return a.merchantName.localeCompare(b.merchantName, 'ar');
    });
}
