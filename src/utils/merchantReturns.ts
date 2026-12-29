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

export function getMerchantReturnGroupPendingKeys(group: MerchantReturnGroup): string[] {
  const keys = new Set<string>();
  group.batchIds.forEach((id) => {
    const clean = String(id).trim();
    if (clean) keys.add(`BATCH:${clean}`);
  });
  group.items.forEach((item) => {
    const tr = normalizeKey(item.trackingNumber);
    if (tr) keys.add(tr);
    if (item.shipmentId) {
      const sid = String(item.shipmentId).trim();
      if (sid && !/^(ret|stop|order)-/i.test(sid)) keys.add(`ID:${sid}`);
    }
    if (item.batchId) {
      const bid = String(item.batchId).trim();
      if (bid) keys.add(`BATCH:${bid}`);
    }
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
