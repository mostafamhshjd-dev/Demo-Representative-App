import {
  BranchMode,
  BranchTarget,
  CourierProfile,
  CustodyParcel,
  CustodySummary,
  MerchantPayoutBatch,
  MerchantReturnBatch,
  MerchantReturnHandoffStatus,
  MerchantReturnShipmentItem,
  PickupWaybillItem,
  ShipmentTask,
  TaskCategory,
  TenantBranding,
  TransferHandoff,
  TransferShipmentItem,
} from '../types/courier';
import { DEMO_CUSTODY } from '../data/previewData';
import {
  extractTenantModeFlags,
  normalizeTenantBranding,
  sanitizeTenantSlug,
} from '../config/api.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

function toNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && !Number.isNaN(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallback;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function pickNonEmptyString(...values: unknown[]): string {
  for (const val of values) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed) return trimmed;
    }
  }
  return '';
}

export function extractBranchName(...sources: Array<AnyRecord | null | undefined>): string {
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    const branchObj = src.branch && typeof src.branch === 'object' ? src.branch : null;
    const hubObj = src.hub && typeof src.hub === 'object' ? src.hub : null;
    const found = pickNonEmptyString(
      src.branch_name,
      src.branch_name_ar,
      branchObj?.name,
      branchObj?.branch_name,
      branchObj?.name_ar,
      branchObj?.title,
      typeof src.branch === 'string' ? src.branch : '',
      src.hub_name,
      hubObj?.name,
      src.depot_name
    );
    if (found) return found;
  }
  return '';
}

export function extractMerchantName(...sources: Array<AnyRecord | null | undefined>): string {
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    const merchantObj = src.merchant && typeof src.merchant === 'object' ? src.merchant : null;
    const senderObj = src.sender && typeof src.sender === 'object' ? src.sender : null;
    const found = pickNonEmptyString(
      merchantObj?.company_name,
      src.company_name,
      src.merchant_company_name,
      merchantObj?.business_name,
      merchantObj?.store_name,
      merchantObj?.name,
      senderObj?.company_name,
      senderObj?.name,
      src.merchant_name,
      src.sender_name,
      src.store_name,
      src.business_name,
      src.client_name
    );
    if (found) return found;
  }
  return '';
}

export function extractNeighborhoodName(
  ...sources: Array<AnyRecord | null | undefined>
): string {
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    const addrObj =
      src.address && typeof src.address === 'object' ? (src.address as AnyRecord) : null;
    const addrDataObj =
      src.address_data && typeof src.address_data === 'object'
        ? (src.address_data as AnyRecord)
        : null;
    const addrInfoObj =
      src.address_info && typeof src.address_info === 'object'
        ? (src.address_info as AnyRecord)
        : null;
    const locObj =
      src.location && typeof src.location === 'object' ? (src.location as AnyRecord) : null;
    const found = pickNonEmptyString(
      src.neighborhood_name,
      src.neighborhood,
      src.neighborhood_ar,
      src.receiver_neighborhood,
      src.customer_neighborhood,
      src.address_neighborhood,
      src.sub_district,
      src.sub_area,
      addrDataObj?.neighborhood_name,
      addrDataObj?.neighborhood,
      addrInfoObj?.neighborhood_name,
      addrInfoObj?.neighborhood,
      addrObj?.neighborhood_name,
      addrObj?.neighborhood,
      locObj?.neighborhood_name,
      locObj?.neighborhood
    );
    if (found) return found;
  }
  return '';
}

export function formatAreaWithNeighborhood(
  district?: string,
  neighborhoodName?: string
): string {
  const area = (district || '').trim();
  const nb = (neighborhoodName || '').trim();
  if (!nb) return area;
  if (!area) return nb;
  if (area.includes(nb)) return area;
  return `${area} — ${nb}`;
}

export function extractCurrencySymbol(
  ...sources: Array<AnyRecord | null | undefined>
): string {
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    const found = pickNonEmptyString(
      src.currency_symbol,
      src.regional?.currency_symbol,
      src.regional_settings?.currency_symbol,
      src.settings?.currency_symbol,
      src.courier?.currency_symbol,
      src.currency_code
    );
    if (found) return found;
  }
  return '';
}

export function extractAuthPayload(raw: AnyRecord): {
  token: string;
  courier: CourierProfile;
  tenantSlug?: string;
  tenantBranding?: TenantBranding;
} {
  const container = raw?.data ?? raw ?? {};
  const rawToken = String(
    container.token ||
      container.access_token ||
      container.api_token ||
      container.auth_token ||
      container.bearer_token ||
      raw?.token ||
      raw?.access_token ||
      raw?.api_token ||
      ''
  ).trim();
  const token = rawToken.replace(/^Bearer\s+/i, '').trim();

  const u = container.user || container.courier || container.profile || container;
  const tenantObj =
    (container.tenant && typeof container.tenant === 'object' ? container.tenant : null) ||
    (raw?.tenant && typeof raw.tenant === 'object' ? raw.tenant : null) ||
    (container.company && typeof container.company === 'object' ? container.company : null) ||
    (raw?.company && typeof raw.company === 'object' ? raw.company : null) ||
    (container.branding && typeof container.branding === 'object' ? container.branding : null) ||
    (raw?.branding && typeof raw.branding === 'object' ? raw.branding : null);

  const rawTenantSlug = pickNonEmptyString(
    tenantObj?.slug,
    tenantObj?.tenant_slug,
    tenantObj?.code,
    container.tenant_slug,
    u.tenant_slug,
    raw?.tenant_slug
  );
  const tenantSlug = sanitizeTenantSlug(rawTenantSlug) || undefined;

  const branchName = extractBranchName(u, container, raw);
  const zoneName = pickNonEmptyString(u.zone, u.area, u.region, branchName);
  const zoneTag = pickNonEmptyString(u.zone_tag, u.sector);

  const currencySymbol = extractCurrencySymbol(u, tenantObj, container, raw);

  const normalizedBranding = tenantObj
    ? normalizeTenantBranding(tenantObj, tenantSlug || '')
    : tenantSlug || container.company_name || container.logo_url
      ? normalizeTenantBranding(container, tenantSlug || '')
      : null;

  const modeFlags = extractTenantModeFlags(u, tenantObj, container, raw);

  const tenantBranding =
    (normalizedBranding &&
      (normalizedBranding.slug ||
        normalizedBranding.name ||
        normalizedBranding.logoUrl ||
        normalizedBranding.branchMode !== undefined ||
        normalizedBranding.liveMapEnabled !== undefined ||
        normalizedBranding.branchTransferEnabled !== undefined ||
        normalizedBranding.isSingleBranch !== undefined ||
        normalizedBranding.dispatchEnabled !== undefined)) ||
    Object.keys(modeFlags).length > 0
      ? {
          ...(normalizedBranding || { slug: tenantSlug || '', name: '' }),
          slug: normalizedBranding?.slug || tenantSlug || '',
          currencySymbol: normalizedBranding?.currencySymbol || currencySymbol || undefined,
          ...modeFlags,
        }
      : undefined;

  const courier: CourierProfile = {
    id: String(u.id ?? u.courier_id ?? ''),
    name: pickNonEmptyString(u.name, u.full_name, u.courier_name, ''),
    code: pickNonEmptyString(u.code, u.employee_code, u.id ? `#CP-${u.id}` : ''),
    phone: String(u.phone ?? u.mobile ?? u.username ?? ''),
    zone: zoneName,
    branch: branchName,
    zoneTag,
    vehicle: pickNonEmptyString(u.vehicle, u.vehicle_info, ''),
    shiftLabel: pickNonEmptyString(u.shift_label, u.shift_name, ''),
    avatarUrl: u.avatar || u.avatar_url || u.photo || undefined,
    currencySymbol: currencySymbol || undefined,
    ...modeFlags,
    deliveryRate: toNumber(u.delivery_rate ?? u.success_rate, 0),
    deliveryRateDelta: pickNonEmptyString(u.delivery_rate_delta, ''),
    completedToday: toNumber(u.completed_today ?? u.delivered_today, 0),
    totalToday: toNumber(u.total_today ?? u.assigned_today, 0),
    rating: toNumber(u.rating, 0),
    ratingCount: toNumber(u.rating_count ?? u.reviews_count, 0),
    weeklyCompleted: toNumber(u.weekly_completed, 0),
    weeklyTarget: toNumber(u.weekly_target, 0),
    weeklyBonus: toNumber(u.weekly_bonus, 0),
    dispatcherPhone: pickNonEmptyString(u.dispatcher_phone, u.branch_phone, ''),
  };

  return { token, courier, tenantSlug, tenantBranding };
}

function normalizeCategory(
  rawCat: unknown,
  status: string,
  statusId?: number | null,
  statusLabel?: string
): TaskCategory {
  if (statusId === 4 || statusId === 5) return 'pickup';
  if (statusId === 7) return 'delivery';
  if (statusId === 15) return 'merchant_returns';

  const c = String(rawCat || '').toLowerCase();
  const s = `${status} ${statusLabel || ''}`.toLowerCase();

  if (
    c.includes('merchant_return') ||
    s.includes('merchant_return') ||
    s.includes('مرتجع للتاجر') ||
    s.includes('راجع للتاجر')
  ) {
    return 'merchant_returns';
  }
  if (
    c.includes('pickup') ||
    c.includes('collect') ||
    c.includes('batch') ||
    s.includes('pickup') ||
    s.includes('picked_up') ||
    s.includes('awaiting_pickup') ||
    s.includes('بيك') ||
    s.includes('استلام المندوب') ||
    s.includes('في عهدة المندوب')
  ) {
    return 'pickup';
  }
  if (
    c.includes('return') ||
    s.includes('return') ||
    s.includes('refus') ||
    s.includes('postpon') ||
    s.includes('مرتجع') ||
    s.includes('مؤجل') ||
    s.includes('رفض')
  ) {
    return 'returns';
  }
  return 'delivery';
}

export function normalizeShipment(
  item: AnyRecord,
  forcedCategory?: TaskCategory
): ShipmentTask {
  const statusId = toNullableNumber(
    item.status_id ?? item.shipment_status_id ?? item.current_status_id
  );
  const statusLabel = String(
    item.status_name_ar ??
      item.status_ar ??
      item.status_label ??
      item.status_name ??
      ''
  ).trim() || undefined;

  const defaultStatus =
    statusId === 4
      ? 'awaiting_pickup'
      : statusId === 5
        ? 'picked_up'
        : statusId === 7
          ? 'out_for_delivery'
          : 'out_for_delivery';

  const status = String(
    item.status ?? item.status_code ?? item.status_slug ?? item.shipment_status ?? defaultStatus
  );

  const category =
    forcedCategory ??
    normalizeCategory(item.type ?? item.task_type ?? item.category, status, statusId, statusLabel);

  const cod = toNumber(
    item.cod_amount ?? item.cod ?? item.amount_to_collect ?? item.cash_on_delivery,
    0
  );
  const shippingFee = Math.max(
    0,
    toNumber(
      item.shipping_fee ??
        item.shipping_fees ??
        item.delivery_fee ??
        item.shipping_cost ??
        item.delivery_cost ??
        item.fees,
      0
    )
  );
  const tracking = String(
    item.tracking_number ??
      item.waybill ??
      item.awb ??
      item.batch_code ??
      item.code ??
      `WS-${item.id ?? item.shipment_id ?? '00000'}`
  ).replace(/^#/, '');

  const rawPriority = String(item.priority ?? '').toLowerCase();
  let priority: 'urgent' | 'high_value' | 'normal' = 'normal';
  if (rawPriority === 'urgent' || rawPriority === 'express' || item.is_urgent) {
    priority = 'urgent';
  } else if (rawPriority === 'high_value' || cod >= 1000) {
    priority = 'high_value';
  }

  const isPickup = category === 'pickup';
  const isPickupBatch = Boolean(
    item.is_pickup_batch || item.is_batch || (item.batch_code && !item.tracking_number)
  );
  const batchIdRaw = item.pickup_batch_id ?? item.batch_id ?? (isPickupBatch ? item.id : undefined);

  const merchantName =
    extractMerchantName(item) ||
    pickNonEmptyString(item.customer_name) ||
    'تاجر';

  const customerName = isPickup
    ? merchantName
    : pickNonEmptyString(
        item.customer_name,
        item.receiver_name,
        item.recipient_name,
        item.client_name
      ) || 'عميل';

  const merchantObj =
    item.merchant && typeof item.merchant === 'object' ? (item.merchant as AnyRecord) : null;
  const storeObj =
    item.store && typeof item.store === 'object' ? (item.store as AnyRecord) : null;
  const senderObj =
    item.sender && typeof item.sender === 'object' ? (item.sender as AnyRecord) : null;

  const merchantPhone = pickNonEmptyString(
    item.merchant_phone,
    item.store_phone,
    item.sender_phone,
    item.pickup_phone,
    item.merchant_mobile,
    item.store_mobile,
    item.sender_mobile,
    merchantObj?.phone,
    merchantObj?.mobile,
    merchantObj?.store_phone,
    merchantObj?.contact_phone,
    storeObj?.phone,
    storeObj?.mobile,
    senderObj?.phone,
    senderObj?.mobile,
    item.contact_phone,
    isPickup ? item.phone : '',
    isPickup ? item.mobile : ''
  );

  const merchantAddress = pickNonEmptyString(
    item.pickup_address,
    item.merchant_address,
    item.store_address,
    item.sender_address,
    merchantObj?.address,
    storeObj?.address,
    senderObj?.address,
    isPickup ? item.address : ''
  );

  const merchantLat = toNullableNumber(
    item.pickup_lat ??
      item.merchant_lat ??
      item.store_lat ??
      item.sender_lat ??
      item.origin_lat ??
      merchantObj?.lat ??
      merchantObj?.latitude ??
      storeObj?.lat ??
      storeObj?.latitude ??
      senderObj?.lat ??
      senderObj?.latitude ??
      (isPickup ? item.lat ?? item.latitude ?? item.coords?.lat : null)
  );

  const merchantLng = toNullableNumber(
    item.pickup_lng ??
      item.pickup_lon ??
      item.merchant_lng ??
      item.merchant_lon ??
      item.store_lng ??
      item.store_lon ??
      item.sender_lng ??
      item.sender_lon ??
      item.origin_lng ??
      merchantObj?.lng ??
      merchantObj?.lon ??
      merchantObj?.longitude ??
      storeObj?.lng ??
      storeObj?.lon ??
      storeObj?.longitude ??
      senderObj?.lng ??
      senderObj?.lon ??
      senderObj?.longitude ??
      (isPickup ? item.lng ?? item.lon ?? item.longitude ?? item.coords?.lng : null)
  );

  const customerPhone = isPickup
    ? merchantPhone ||
      String(item.customer_phone ?? item.phone ?? '')
    : String(
        item.customer_phone ??
          item.receiver_phone ??
          item.recipient_phone ??
          item.receiver_mobile ??
          item.phone ??
          ''
      );

  const rawAltPhone = isPickup
    ? ''
    : pickNonEmptyString(
        item.customer_alt_phone,
        item.receiver_alt_phone,
        item.receiver_phone_2,
        item.customer_phone_2,
        item.alt_phone,
        item.alternate_phone,
        item.secondary_phone,
        item.phone_2,
        item.phone2,
        item.other_phone,
        item.extra_phone
      );
  const customerAltPhone =
    rawAltPhone && rawAltPhone !== customerPhone ? rawAltPhone : undefined;

  const orderValue = toNullableNumber(
    item.order_value ??
      item.order_amount ??
      item.subtotal ??
      item.sub_total ??
      item.product_price ??
      item.items_price ??
      item.goods_value ??
      item.package_value
  );

  const address = isPickup
    ? String(
        item.pickup_address ??
          item.merchant_address ??
          item.sender_address ??
          item.address ??
          item.full_address ??
          ''
      )
    : String(
        item.address ??
          item.delivery_address ??
          item.receiver_address ??
          item.full_address ??
          ''
      );

  const lat = isPickup
    ? toNullableNumber(
        item.pickup_lat ?? item.merchant_lat ?? item.lat ?? item.latitude ?? item.coords?.lat
      )
    : toNullableNumber(
        item.lat ?? item.latitude ?? item.delivery_lat ?? item.coords?.lat
      );

  const lng = isPickup
    ? toNullableNumber(
        item.pickup_lng ??
          item.merchant_lng ??
          item.lng ??
          item.lon ??
          item.longitude ??
          item.coords?.lng
      )
    : toNullableNumber(
        item.lng ?? item.lon ?? item.longitude ?? item.delivery_lng ?? item.coords?.lng
      );

  const shipmentsCount = toNumber(
    item.shipments_count ?? item.orders_count ?? item.parcels_count ?? item.total_shipments,
    0
  );

  const rawWaybills: AnyRecord[] = Array.isArray(item.shipments)
    ? item.shipments
    : Array.isArray(item.waybills)
      ? item.waybills
      : Array.isArray(item.orders)
        ? item.orders
        : Array.isArray(item.parcels)
          ? item.parcels
          : Array.isArray(item.batch_shipments)
            ? item.batch_shipments
            : [];

  const batchShipments: PickupWaybillItem[] | undefined =
    rawWaybills.length > 0
      ? rawWaybills.map((w, idx) => {
          const wStatusId = toNullableNumber(w.status_id ?? w.shipment_status_id);
          const wStatus = String(w.status ?? w.shipment_status ?? '').toLowerCase();
          const wReceived =
            Boolean(w.received) ||
            wStatusId === 5 ||
            wStatus === 'picked_up' ||
            wStatus === 'in_custody' ||
            statusId === 5;
          const wTracking = String(
            w.tracking_number ?? w.waybill ?? w.awb ?? w.code ?? `WS-${w.id ?? idx + 1}`
          ).replace(/^#/, '');
          const wRecipient = pickNonEmptyString(
            w.recipient_name,
            w.receiver_name,
            w.customer_name,
            w.consignee_name
          );
          return {
            id: String(w.id ?? w.shipment_id ?? wTracking),
            trackingNumber: wTracking,
            pieces: Math.max(1, toNumber(w.pieces ?? w.items_count ?? w.quantity, 1)),
            recipientName: wRecipient || undefined,
            itemsSummary: String(
              w.items_summary ??
                w.description ??
                w.contents ??
                w.product_name ??
                w.item_name ??
                'طرد شحن قياسي'
            ),
            notes: w.notes ?? w.pickup_notes ?? w.delivery_notes ?? w.instructions ?? undefined,
            statusId: wStatusId ?? statusId,
            status: wStatus || status,
            received: wReceived,
            receivedVia:
              w.received_via === 'qr' || w.received_via === 'manual'
                ? w.received_via
                : undefined,
          };
        })
      : isPickup
        ? [
            {
              id: String(item.id ?? item.shipment_id ?? tracking),
              trackingNumber: tracking,
              pieces: Math.max(1, toNumber(item.items_count ?? item.pieces ?? item.quantity, 1)),
              recipientName:
                pickNonEmptyString(
                  item.recipient_name,
                  item.receiver_name,
                  item.consignee_name
                ) || undefined,
              itemsSummary: String(
                item.items_summary ??
                  item.description ??
                  item.contents ??
                  item.product_name ??
                  'أمر استلام (بيك أب)'
              ),
              notes:
                item.notes ?? item.pickup_notes ?? item.delivery_notes ?? item.instructions ?? undefined,
              statusId,
              status,
              received: statusId === 5 || status === 'picked_up' || status === 'in_custody',
              receivedVia:
                item.received_via === 'qr' || item.received_via === 'manual'
                  ? item.received_via
                  : undefined,
            },
          ]
        : undefined;

  const effectiveShipmentsCount =
    shipmentsCount > 0
      ? shipmentsCount
      : batchShipments && batchShipments.length > 0
        ? batchShipments.length
        : undefined;

  return {
    id: String(item.id ?? item.shipment_id ?? tracking),
    trackingNumber: tracking,
    category,
    status,
    statusId,
    statusLabel,
    isPickupBatch,
    batchId: batchIdRaw !== undefined && batchIdRaw !== null ? String(batchIdRaw) : undefined,
    batchCode: item.batch_code ? String(item.batch_code) : undefined,
    shipmentsCount: effectiveShipmentsCount,
    batchShipments,
    receivedVia:
      item.received_via === 'qr' || item.received_via === 'manual'
        ? item.received_via
        : undefined,
    priority,
    timeWindow: item.time_window || item.delivery_slot || item.pickup_slot || undefined,
    customerName,
    customerPhone,
    customerAltPhone,
    customerRating:
      item.customer_rating !== undefined &&
      item.customer_rating !== null &&
      item.customer_rating !== ''
        ? toNumber(item.customer_rating, 0) || undefined
        : undefined,
    address,
    district: String(item.district ?? item.area ?? item.city ?? item.zone ?? ''),
    neighborhoodName: extractNeighborhoodName(item) || undefined,
    lat,
    lng,
    distanceKm: toNullableNumber(item.distance_km),
    isNearest: Boolean(item.is_nearest),
    isApproxLocation: Boolean(
      item.is_approx_location ?? item.is_approx ?? item.approx_location
    ),
    currencySymbol: pickNonEmptyString(item.currency_symbol) || undefined,
    codAmount: cod,
    orderValue: orderValue !== null ? orderValue : undefined,
    shippingFee,
    isPrepaid:
      item.is_prepaid !== undefined
        ? Boolean(item.is_prepaid)
        : item.payment_type === 'prepaid' || cod <= 0,
    merchantName,
    merchantAddress: merchantAddress || undefined,
    merchantPhone: merchantPhone || undefined,
    merchantLat,
    merchantLng,
    itemsSummary: String(
      item.items_summary ??
        item.description ??
        item.contents ??
        item.product_name ??
        (isPickup ? 'أمر استلام (بيك أب)' : 'طرد شحن قياسي')
    ),
    itemsCount: Math.max(
      1,
      toNumber(item.items_count ?? item.pieces ?? item.quantity ?? effectiveShipmentsCount, 1)
    ),
    weightKg: item.weight ? toNumber(item.weight, 1) : undefined,
    notes: item.notes ?? item.pickup_notes ?? item.delivery_notes ?? item.instructions ?? undefined,
    otpRequired: item.otp_required !== undefined ? Boolean(item.otp_required) : !isPickup,
    updatedAt: item.updated_at || item.created_at || undefined,
  };
}

export function normalizePickupBatch(batch: AnyRecord): ShipmentTask {
  const rawId = String(batch.id ?? batch.batch_id ?? batch.pickup_batch_id ?? Date.now());
  const rawStatus = String(batch.status ?? batch.batch_status ?? 'awaiting_pickup').toLowerCase();
  const explicitStatusId = toNullableNumber(batch.status_id);

  const isWarehouseReceived =
    explicitStatusId === 6 ||
    rawStatus.includes('warehouse') ||
    rawStatus.includes('handed_over') ||
    rawStatus.includes('completed');

  const isPickedUp =
    !isWarehouseReceived &&
    (explicitStatusId === 5 ||
      rawStatus.includes('picked') ||
      rawStatus.includes('custody') ||
      rawStatus.includes('collected') ||
      rawStatus.includes('received') ||
      rawStatus.includes('في عهدة'));

  const statusId = explicitStatusId ?? (isWarehouseReceived ? 6 : isPickedUp ? 5 : 4);
  const batchCode = String(
    batch.batch_code ?? batch.code ?? batch.reference ?? `PB-${rawId}`
  ).replace(/^#/, '');

  const nestedShipments = Array.isArray(batch.shipments)
    ? batch.shipments
    : Array.isArray(batch.waybills)
      ? batch.waybills
      : Array.isArray(batch.orders)
        ? batch.orders
        : Array.isArray(batch.parcels)
          ? batch.parcels
          : [];

  const count = Math.max(
    1,
    toNumber(
      batch.shipments_count ??
        batch.orders_count ??
        batch.parcels_count ??
        batch.total_shipments ??
        batch.count ??
        (nestedShipments.length > 0 ? nestedShipments.length : 1),
      1
    )
  );

  return normalizeShipment(
    {
      ...batch,
      id: `batch-${rawId}`,
      batch_id: rawId,
      batch_code: batchCode,
      tracking_number: batchCode,
      is_pickup_batch: true,
      status_id: statusId,
      status: isWarehouseReceived
        ? 'received_at_warehouse'
        : isPickedUp
          ? 'picked_up'
          : 'awaiting_pickup',
      shipments_count: count,
      items_count: count,
      shipments: nestedShipments,
      is_prepaid: true,
      cod_amount: toNumber(batch.total_cod ?? batch.cod_amount, 0),
    },
    'pickup'
  );
}

function isWarehouseCleared(task: ShipmentTask): boolean {
  const s = (task.status || '').toLowerCase();
  return (
    task.statusId === 6 ||
    s === 'received_at_warehouse' ||
    s === 'in_warehouse' ||
    s === 'warehouse_received'
  );
}

function resolveReturnHandoffStatus(record: AnyRecord): MerchantReturnHandoffStatus {
  const explicit = String(
    record.return_handoff_status ??
      record.handoff_status ??
      record.merchant_confirm_status ??
      record.return_status ??
      ''
  )
    .trim()
    .toLowerCase();
  const statusText = String(record.status ?? record.batch_status ?? '').trim().toLowerCase();
  const labelText = String(
    record.status_label ?? record.status_name_ar ?? record.status_ar ?? ''
  )
    .trim()
    .toLowerCase();
  const combined = `${explicit} ${statusText} ${labelText}`;

  if (
    record.merchant_confirmed === true ||
    record.merchant_confirmed === 1 ||
    record.returned_to_merchant === true ||
    explicit === 'confirmed' ||
    explicit === 'merchant_confirmed' ||
    explicit === 'delivered_to_merchant' ||
    explicit === 'handed_over_to_merchant' ||
    statusText === 'delivered_to_merchant' ||
    statusText === 'handed_over_to_merchant' ||
    statusText === 'merchant_confirmed' ||
    statusText === 'returned_to_merchant'
  ) {
    return 'confirmed';
  }

  if (
    record.awaiting_merchant_confirm === true ||
    record.awaiting_merchant_confirm === 1 ||
    record.awaiting_merchant_confirmation === true ||
    record.awaiting_merchant_confirmation === 1 ||
    record.pending_merchant_confirm === true ||
    record.pending_merchant_confirm === 1 ||
    record.pending_merchant_confirmation === true ||
    record.return_requested === true ||
    record.return_requested === 1 ||
    combined.includes('awaiting_merchant') ||
    combined.includes('pending_merchant') ||
    combined.includes('pending_confirm') ||
    combined.includes('return_requested') ||
    combined.includes('handoff_requested') ||
    combined.includes('بانتظار تأكيد التاجر') ||
    combined.includes('انتظار تأكيد')
  ) {
    return 'pending_merchant_confirm';
  }

  return 'in_custody';
}

export function normalizeMerchantReturnBatch(batch: AnyRecord): MerchantReturnBatch | null {
  if (!batch || typeof batch !== 'object') return null;

  const rawStatus = String(batch.status ?? batch.batch_status ?? 'pending').toLowerCase();
  const statusId = toNullableNumber(batch.status_id ?? batch.batch_status_id);
  const returnHandoffStatus = resolveReturnHandoffStatus(batch);

  const isCompleted =
    returnHandoffStatus === 'confirmed' ||
    statusId === 8 ||
    rawStatus === 'delivered' ||
    rawStatus === 'delivered_to_merchant' ||
    rawStatus === 'handed_over_to_merchant' ||
    rawStatus === 'completed' ||
    rawStatus === 'settled';

  if (isCompleted) return null;

  const rawId = String(batch.id ?? batch.batch_id ?? batch.return_batch_id ?? Date.now());
  const batchId = String(batch.batch_id ?? batch.return_batch_id ?? batch.id ?? rawId);
  const batchCode = String(
    batch.batch_code ?? batch.code ?? batch.reference ?? `RB-${batchId}`
  ).replace(/^#/, '');

  const merchantObj = batch.merchant && typeof batch.merchant === 'object' ? batch.merchant : null;
  const merchantName = extractMerchantName(batch) || 'تاجر';
  const merchantPhone = pickNonEmptyString(
    batch.merchant_phone,
    merchantObj?.phone,
    merchantObj?.mobile,
    batch.sender_phone,
    batch.contact_phone,
    batch.phone
  );
  const address = pickNonEmptyString(
    batch.merchant_address,
    batch.return_address,
    batch.pickup_address,
    batch.address,
    batch.full_address,
    merchantObj?.address
  );

  const lat = toNullableNumber(
    batch.merchant_lat ??
      batch.pickup_lat ??
      batch.lat ??
      batch.latitude ??
      merchantObj?.lat ??
      merchantObj?.latitude ??
      batch.coords?.lat
  );
  const lng = toNullableNumber(
    batch.merchant_lng ??
      batch.pickup_lng ??
      batch.lng ??
      batch.lon ??
      batch.longitude ??
      merchantObj?.lng ??
      merchantObj?.longitude ??
      batch.coords?.lng
  );

  const rawItems: AnyRecord[] = Array.isArray(batch.shipments)
    ? batch.shipments
    : Array.isArray(batch.return_shipments)
      ? batch.return_shipments
      : Array.isArray(batch.waybills)
        ? batch.waybills
        : Array.isArray(batch.orders)
          ? batch.orders
          : Array.isArray(batch.items)
            ? batch.items
            : [];

  const shipments: MerchantReturnShipmentItem[] = rawItems.map((w, idx) => {
    const tracking = String(
      w.tracking_number ?? w.waybill ?? w.awb ?? w.code ?? `WS-R-${w.id ?? idx + 1}`
    ).replace(/^#/, '');
    const pieces = Math.max(
      1,
      toNumber(w.returned_pieces ?? w.pieces ?? w.items_count ?? w.quantity, 1)
    );
    return {
      id: String(w.id ?? w.shipment_id ?? tracking),
      trackingNumber: tracking,
      pieces,
      recipientName:
        pickNonEmptyString(w.recipient_name, w.receiver_name, w.customer_name) || undefined,
      itemsSummary:
        pickNonEmptyString(w.items_summary, w.description, w.contents, w.reason, w.product_name) ||
        undefined,
      notes: pickNonEmptyString(w.notes, w.return_reason, w.reason) || undefined,
      statusId: toNullableNumber(w.status_id ?? w.shipment_status_id),
      status: w.status ? String(w.status) : undefined,
    };
  });

  const explicitCount = toNumber(
    batch.shipments_count ?? batch.orders_count ?? batch.returns_count ?? batch.count,
    0
  );
  const shipmentsCount = Math.max(explicitCount, shipments.length, 1);
  const piecesFromItems = shipments.reduce((acc, s) => acc + s.pieces, 0);
  const totalPieces = Math.max(
    toNumber(batch.total_pieces ?? batch.pieces_count ?? batch.pieces, 0),
    piecesFromItems,
    shipmentsCount
  );

  const cashToMerchant = Math.max(
    0,
    toNumber(
      batch.cash_to_merchant ??
        batch.payout_amount ??
        batch.cash_amount ??
        batch.merchant_payout ??
        batch.cash_due,
      0
    )
  );

  return {
    id: `mrb-${batchId}`,
    batchId,
    batchCode,
    merchantId:
      batch.merchant_id !== undefined && batch.merchant_id !== null
        ? String(batch.merchant_id)
        : merchantObj?.id !== undefined
          ? String(merchantObj.id)
          : undefined,
    merchantName,
    merchantPhone,
    address,
    lat,
    lng,
    distanceKm: toNullableNumber(batch.distance_km),
    isNearest: Boolean(batch.is_nearest),
    isApproxLocation: Boolean(
      batch.is_approx_location ?? batch.is_approx ?? batch.approx_location
    ),
    currencySymbol: pickNonEmptyString(batch.currency_symbol) || undefined,
    shipmentsCount,
    totalPieces,
    cashToMerchant,
    status: rawStatus,
    statusId,
    statusLabel:
      pickNonEmptyString(batch.status_label, batch.status_name_ar, batch.status_ar) || undefined,
    returnHandoffStatus,
    awaitingMerchantConfirm: returnHandoffStatus === 'pending_merchant_confirm',
    notes: pickNonEmptyString(batch.notes, batch.instructions) || undefined,
    shipments,
    updatedAt: batch.updated_at || batch.created_at || undefined,
  };
}

export function normalizeBranchTarget(rawTarget: unknown): BranchTarget | null {
  if (!rawTarget || typeof rawTarget !== 'object') return null;
  const b = rawTarget as AnyRecord;
  const lat = toNullableNumber(b.lat ?? b.latitude ?? b.branch_lat ?? b.coords?.lat);
  const lng = toNullableNumber(b.lng ?? b.lon ?? b.longitude ?? b.branch_lng ?? b.coords?.lng);
  const name = pickNonEmptyString(
    b.name,
    b.branch_name,
    b.branch_name_ar,
    b.title,
    b.label
  );
  if (!name && lat === null && lng === null) return null;
  return {
    id: b.id !== undefined && b.id !== null ? String(b.id) : undefined,
    name: name || 'الفرع',
    address: pickNonEmptyString(b.address, b.branch_address, b.location) || undefined,
    phone: pickNonEmptyString(b.phone, b.branch_phone, b.dispatcher_phone) || undefined,
    lat,
    lng,
    distanceKm: toNullableNumber(b.distance_km),
    reason: pickNonEmptyString(b.reason, b.message, b.note) || undefined,
  };
}

function resolveTransferRole(item: AnyRecord): 'sender' | 'receiver' {
  if (item.is_receiver === true || item.is_receiving_courier === true) return 'receiver';
  if (item.is_sender === true || item.is_sending_courier === true) return 'sender';
  const rawRole = String(
    item.role ??
      item.handoff_role ??
      item.courier_role ??
      item.assignment_role ??
      item.transfer_role ??
      item.direction ??
      item.type ??
      ''
  )
    .trim()
    .toLowerCase();

  if (
    rawRole.includes('receiv') ||
    rawRole.includes('incom') ||
    rawRole.includes('dest') ||
    rawRole.includes('pickup_from_courier') ||
    rawRole.includes('استلام')
  ) {
    return 'receiver';
  }
  return 'sender';
}

export function normalizeTransferHandoff(item: AnyRecord, idx = 0): TransferHandoff | null {
  if (!item || typeof item !== 'object') return null;

  const rawStatus = String(item.status ?? item.transfer_status ?? '').trim().toLowerCase();
  if (
    rawStatus === 'completed' ||
    rawStatus === 'cancelled' ||
    rawStatus === 'canceled' ||
    rawStatus === 'closed' ||
    rawStatus === 'received_at_branch' ||
    rawStatus === 'delivered_to_branch'
  ) {
    return null;
  }

  const role = resolveTransferRole(item);

  const sourceBranchObj =
    item.from_branch && typeof item.from_branch === 'object'
      ? item.from_branch
      : item.source_branch && typeof item.source_branch === 'object'
        ? item.source_branch
        : item.origin_branch && typeof item.origin_branch === 'object'
          ? item.origin_branch
          : null;

  const branchObj =
    item.target_branch && typeof item.target_branch === 'object'
      ? item.target_branch
      : item.to_branch && typeof item.to_branch === 'object'
        ? item.to_branch
        : item.destination_branch && typeof item.destination_branch === 'object'
          ? item.destination_branch
          : item.receiving_branch && typeof item.receiving_branch === 'object'
            ? item.receiving_branch
            : item.branch && typeof item.branch === 'object'
              ? item.branch
              : null;

  const counterpartObj =
    item.counterpart && typeof item.counterpart === 'object'
      ? item.counterpart
      : item.counterpart_courier && typeof item.counterpart_courier === 'object'
        ? item.counterpart_courier
        : item.peer && typeof item.peer === 'object'
          ? item.peer
          : item.other_courier && typeof item.other_courier === 'object'
            ? item.other_courier
            : item.assigned_courier && typeof item.assigned_courier === 'object'
              ? item.assigned_courier
              : role === 'sender' && item.receiving_courier && typeof item.receiving_courier === 'object'
                ? item.receiving_courier
                : role === 'sender' && item.receiver_courier && typeof item.receiver_courier === 'object'
                  ? item.receiver_courier
                  : role === 'receiver' && item.sending_courier && typeof item.sending_courier === 'object'
                    ? item.sending_courier
                    : role === 'receiver' && item.sender_courier && typeof item.sender_courier === 'object'
                      ? item.sender_courier
                      : null;

  const targetBranchLat = toNullableNumber(
    item.target_branch_lat ??
      item.destination_branch_lat ??
      item.receiving_branch_lat ??
      item.to_branch_lat ??
      item.branch_lat ??
      branchObj?.lat ??
      branchObj?.latitude ??
      branchObj?.coords?.lat
  );
  const targetBranchLng = toNullableNumber(
    item.target_branch_lng ??
      item.destination_branch_lng ??
      item.receiving_branch_lng ??
      item.to_branch_lng ??
      item.branch_lng ??
      branchObj?.lng ??
      branchObj?.lon ??
      branchObj?.longitude ??
      branchObj?.coords?.lng
  );

  const counterpartLat = toNullableNumber(
    item.counterpart_lat ??
      item.peer_lat ??
      item.other_courier_lat ??
      item.courier_lat ??
      (role === 'sender'
        ? item.receiving_courier_lat ?? item.receiver_courier_lat
        : item.sending_courier_lat ?? item.sender_courier_lat) ??
      counterpartObj?.lat ??
      counterpartObj?.latitude ??
      counterpartObj?.last_lat ??
      counterpartObj?.coords?.lat ??
      (Number(item.phase) === 2 ? item.lat ?? item.latitude : null)
  );
  const counterpartLng = toNullableNumber(
    item.counterpart_lng ??
      item.peer_lng ??
      item.other_courier_lng ??
      item.courier_lng ??
      (role === 'sender'
        ? item.receiving_courier_lng ?? item.receiver_courier_lng
        : item.sending_courier_lng ?? item.sender_courier_lng) ??
      counterpartObj?.lng ??
      counterpartObj?.lon ??
      counterpartObj?.longitude ??
      counterpartObj?.last_lng ??
      counterpartObj?.coords?.lng ??
      (Number(item.phase) === 2 ? item.lng ?? item.lon ?? item.longitude : null)
  );

  const counterpartCourierId =
    item.counterpart_courier_id !== undefined && item.counterpart_courier_id !== null
      ? String(item.counterpart_courier_id)
      : role === 'sender' && item.receiving_courier_id !== undefined && item.receiving_courier_id !== null
        ? String(item.receiving_courier_id)
        : role === 'receiver' && item.sending_courier_id !== undefined && item.sending_courier_id !== null
          ? String(item.sending_courier_id)
          : counterpartObj?.id !== undefined && counterpartObj?.id !== null
            ? String(counterpartObj.id)
            : undefined;

  const counterpartName =
    pickNonEmptyString(
      item.counterpart_name,
      item.peer_name,
      item.other_courier_name,
      role === 'sender' ? item.receiving_courier_name : item.sending_courier_name,
      role === 'sender' ? item.receiver_courier_name : item.sender_courier_name,
      item.receiver_courier_name,
      item.sender_courier_name,
      item.courier_name,
      counterpartObj?.name,
      counterpartObj?.full_name
    ) || undefined;

  const counterpartBranchName =
    pickNonEmptyString(
      item.counterpart_branch_name,
      item.peer_branch_name,
      item.other_courier_branch,
      counterpartObj?.branch_name,
      counterpartObj?.branch?.name,
      typeof counterpartObj?.branch === 'string' ? counterpartObj.branch : ''
    ) || undefined;

  const counterpartPhone =
    pickNonEmptyString(
      item.counterpart_phone,
      item.peer_phone,
      item.other_courier_phone,
      role === 'sender' ? item.receiving_courier_phone : item.sending_courier_phone,
      role === 'sender' ? item.receiver_courier_phone : item.sender_courier_phone,
      item.courier_phone,
      counterpartObj?.phone,
      counterpartObj?.mobile
    ) || undefined;

  const explicitPhase = toNullableNumber(item.phase ?? item.stage ?? item.handoff_phase);
  const hasCounterpartAssigned = Boolean(
    counterpartCourierId ||
      counterpartName ||
      (counterpartLat !== null && counterpartLng !== null)
  );
  const phase: 1 | 2 = explicitPhase === 2 || hasCounterpartAssigned ? 2 : 1;

  const distanceKm = toNullableNumber(
    item.distance_km ?? item.counterpart_distance_km ?? item.live_distance_km
  );
  const branchDistanceKm = toNullableNumber(
    item.branch_distance_km ?? item.target_branch_distance_km ?? item.to_branch_distance_km
  );
  const distanceMeters = toNullableNumber(item.distance_meters ?? item.distance_m);
  const isMeetingPoint = Boolean(
    item.is_meeting_point ||
      item.at_meeting_point ||
      (phase === 2 && distanceMeters !== null && distanceMeters <= 300) ||
      (phase === 2 && distanceKm !== null && distanceKm <= 0.3)
  );

  const transferId = String(
    item.transfer_id ?? item.branch_transfer_id ?? item.handoff_id ?? item.id ?? item.shipment_id ?? idx + 1
  );
  const trackingNumber = String(
    item.transfer_code ??
      item.transfer_number ??
      item.manifest_code ??
      item.manifest_number ??
      item.waybill_number ??
      item.tracking_number ??
      item.waybill ??
      item.awb ??
      item.batch_code ??
      item.code ??
      `TR-${transferId}`
  ).replace(/^#/, '');

  // Parse nested waybills/shipments (supports both object arrays and tracking string arrays)
  const rawShipmentsList: unknown[] = Array.isArray(item.shipments)
    ? item.shipments
    : Array.isArray(item.waybills)
      ? item.waybills
      : Array.isArray(item.tracking_numbers)
        ? item.tracking_numbers
        : Array.isArray(item.awbs)
          ? item.awbs
          : Array.isArray(item.parcels)
            ? item.parcels
            : Array.isArray(item.orders)
              ? item.orders
              : Array.isArray(item.items)
                ? item.items
                : [];

  const shipments: TransferShipmentItem[] = rawShipmentsList
    .map((entry, sIdx): TransferShipmentItem | null => {
      if (typeof entry === 'string' || typeof entry === 'number') {
        const code = String(entry).replace(/^#/, '').trim();
        if (!code) return null;
        return { id: `${transferId}-s-${sIdx}`, trackingNumber: code };
      }
      if (entry && typeof entry === 'object') {
        const w = entry as AnyRecord;
        const code = String(
          w.tracking_number ?? w.waybill ?? w.awb ?? w.code ?? w.barcode ?? `GM-${w.id ?? sIdx + 1}`
        )
          .replace(/^#/, '')
          .trim();
        if (!code) return null;
        return {
          id: String(w.id ?? w.shipment_id ?? `${transferId}-s-${sIdx}`),
          trackingNumber: code,
          pieces: toNullableNumber(w.pieces ?? w.items_count ?? w.quantity) ?? undefined,
          recipientName:
            pickNonEmptyString(w.recipient_name, w.receiver_name, w.customer_name) || undefined,
          statusLabel:
            pickNonEmptyString(w.status_name_ar, w.status_label, w.status) || undefined,
        };
      }
      return null;
    })
    .filter((s): s is TransferShipmentItem => s !== null);

  const explicitCount = toNumber(
    item.shipments_count ??
      item.parcels_count ??
      item.orders_count ??
      item.waybills_count ??
      item.items_count ??
      item.count,
    0
  );
  const shipmentsCount = Math.max(explicitCount, shipments.length, 1);
  const piecesFromItems = shipments.reduce((sum, s) => sum + (s.pieces ?? 1), 0);
  const totalPieces =
    toNullableNumber(item.total_pieces ?? item.pieces_count) ??
    (shipments.length > 0 ? piecesFromItems : undefined);

  const sourceBranchName =
    pickNonEmptyString(
      item.from_branch_name,
      item.source_branch_name,
      item.origin_branch_name,
      sourceBranchObj?.name,
      sourceBranchObj?.branch_name,
      typeof item.from_branch === 'string' ? item.from_branch : ''
    ) || undefined;

  const targetBranchName =
    pickNonEmptyString(
      item.target_branch_name,
      item.destination_branch_name,
      item.receiving_branch_name,
      item.to_branch_name,
      item.branch_name,
      branchObj?.name,
      branchObj?.branch_name,
      branchObj?.name_ar,
      typeof item.to_branch === 'string' ? item.to_branch : ''
    ) || undefined;

  const targetBranchAddress =
    pickNonEmptyString(
      item.target_branch_address,
      item.destination_branch_address,
      item.receiving_branch_address,
      item.to_branch_address,
      item.destination_address,
      item.branch_address,
      branchObj?.address,
      branchObj?.full_address,
      branchObj?.location
    ) || undefined;

  const targetBranchPhone =
    pickNonEmptyString(
      item.target_branch_phone,
      item.destination_branch_phone,
      item.receiving_branch_phone,
      item.to_branch_phone,
      item.branch_phone,
      branchObj?.phone,
      branchObj?.mobile
    ) || undefined;

  const isNearRoute = Boolean(
    item.is_near_route ?? item.near_route ?? item.on_route ?? item.near_courier_route
  );

  const handoffStage =
    pickNonEmptyString(
      item.handoff_stage,
      item.transfer_stage,
      item.stage_code,
      rawStatus === 'awaiting_receiver_confirm' ? 'awaiting_receiver_confirm' : ''
    ) ||
    (item.sender_confirmed === true && item.receiver_confirmed !== true
      ? 'awaiting_receiver_confirm'
      : undefined);

  const awaitingMyReceiveConfirm =
    item.awaiting_my_receive_confirm !== undefined
      ? Boolean(item.awaiting_my_receive_confirm)
      : role === 'receiver' && handoffStage === 'awaiting_receiver_confirm';

  // Once the receiving courier confirms receipt, the transfer moves from Tasks/Map to Custody until delivered to branch.
  if (
    role === 'receiver' &&
    !awaitingMyReceiveConfirm &&
    (item.receiver_confirmed === true ||
      item.is_received === true ||
      rawStatus === 'received' ||
      rawStatus === 'in_custody' ||
      rawStatus === 'received_by_courier' ||
      rawStatus === 'handed_to_receiver' ||
      rawStatus === 'in_receiver_custody' ||
      handoffStage === 'completed' ||
      handoffStage === 'received' ||
      handoffStage === 'received_by_receiver' ||
      handoffStage === 'in_custody' ||
      handoffStage === 'in_receiver_custody')
  ) {
    return null;
  }

  return {
    id: `handoff-${transferId}`,
    transferId,
    shipmentId:
      item.shipment_id !== undefined && item.shipment_id !== null
        ? String(item.shipment_id)
        : undefined,
    trackingNumber,
    phase,
    status: rawStatus || undefined,
    statusId: toNullableNumber(item.status_id ?? item.shipment_status_id),
    statusLabel:
      pickNonEmptyString(item.status_label, item.status_name_ar, item.status_ar) || undefined,
    role,
    sourceBranchName,
    targetBranchName,
    targetBranchAddress,
    targetBranchPhone,
    targetBranchLat,
    targetBranchLng,
    branchDistanceKm,
    counterpartCourierId,
    counterpartName,
    counterpartBranchName,
    counterpartPhone,
    counterpartLat,
    counterpartLng,
    shipmentsCount,
    totalPieces,
    shipments,
    distanceKm,
    distanceMeters,
    isMeetingPoint,
    isNearRoute,
    isNearest: Boolean(item.is_nearest),
    isApproxLocation: Boolean(item.is_approx_location ?? item.is_approx),
    currencySymbol: extractCurrencySymbol(item) || undefined,
    confirmAction: pickNonEmptyString(item.confirm_action, item.action) || undefined,
    handoffStage,
    awaitingMyReceiveConfirm,
    notes: pickNonEmptyString(item.notes, item.instructions) || undefined,
    updatedAt: item.updated_at || item.created_at || undefined,
  };
}

export function normalizeTasksResponse(raw: AnyRecord): {
  tasks: ShipmentTask[];
  merchantReturnBatches: MerchantReturnBatch[];
  transferHandoffs: TransferHandoff[];
  branchTarget: BranchTarget | null;
  shouldReturnToBranch: boolean;
  nearBranchSuggestion: boolean;
  currencySymbol?: string;
  cashCustody?: number;
  completedToday?: number;
  totalToday?: number;
  branchName?: string;
  branchMode?: BranchMode;
  isSingleBranch?: boolean;
  liveMapEnabled?: boolean;
  branchTransferEnabled?: boolean;
  dispatchEnabled?: boolean;
} {
  const payload = raw?.data ?? raw ?? {};
  const collected: ShipmentTask[] = [];
  const seenKeys = new Set<string>();
  const merchantReturnBatches: MerchantReturnBatch[] = [];
  const seenMerchantReturnKeys = new Set<string>();

  const pushUnique = (task: ShipmentTask) => {
    // Automatically hide shipments/batches once warehouse receives them (status_id = 6)
    if (isWarehouseCleared(task)) return;
    const key = `${task.isPickupBatch ? 'batch' : 'ship'}-${task.batchId ?? task.id}-${task.trackingNumber}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      collected.push(task);
    }
  };

  if (Array.isArray(payload)) {
    payload.forEach((item) => pushUnique(normalizeShipment(item)));
  } else if (payload && typeof payload === 'object') {
    // 1. Explicit pickup_batches table records FIRST so child shipments can attach to them
    const batchSources = [
      payload.pickup_batches,
      payload.batches,
      raw?.pickup_batches !== payload.pickup_batches ? raw?.pickup_batches : null,
      raw?.batches !== payload.batches ? raw?.batches : null,
    ];
    batchSources.forEach((arr) => {
      if (Array.isArray(arr)) {
        arr.forEach((batch) => pushUnique(normalizePickupBatch(batch)));
      }
    });

    // 2. Mixed primary collections
    const mixedSources = [
      payload.tasks,
      payload.shipments,
      payload.orders,
      payload.items,
      raw?.tasks !== payload.tasks ? raw?.tasks : null,
      raw?.shipments !== payload.shipments ? raw?.shipments : null,
    ];
    mixedSources.forEach((arr) => {
      if (Array.isArray(arr)) {
        arr.forEach((item) => pushUnique(normalizeShipment(item)));
      }
    });

    // 3. Explicit delivery collections (e.g. status_id = 7)
    const deliverySources = [
      payload.deliveries,
      payload.delivery,
      payload.delivery_shipments,
      payload.out_for_delivery,
      raw?.deliveries !== payload.deliveries ? raw?.deliveries : null,
    ];
    deliverySources.forEach((arr) => {
      if (Array.isArray(arr)) {
        arr.forEach((item) => pushUnique(normalizeShipment(item, 'delivery')));
      }
    });

    // 4. Explicit pickup shipment collections (status_id = 4 / 5)
    const pickupSources = [
      payload.pickups,
      payload.pickup,
      payload.pickup_shipments,
      payload.pickup_orders,
      payload.awaiting_pickup,
      raw?.pickups !== payload.pickups ? raw?.pickups : null,
    ];
    pickupSources.forEach((arr) => {
      if (Array.isArray(arr)) {
        arr.forEach((item) => pushUnique(normalizeShipment(item, 'pickup')));
      }
    });

    // 5. Explicit returns collections
    const returnSources = [
      payload.returns,
      payload.return_shipments,
      raw?.returns !== payload.returns ? raw?.returns : null,
    ];
    returnSources.forEach((arr) => {
      if (Array.isArray(arr)) {
        arr.forEach((item) => pushUnique(normalizeShipment(item, 'returns')));
      }
    });
    // 6. Explicit merchant return batches (مرتجع للتاجر)
    const merchantReturnSources = [
      payload.merchant_return_batches,
      payload.return_batches,
      raw?.merchant_return_batches !== payload.merchant_return_batches
        ? raw?.merchant_return_batches
        : null,
      raw?.return_batches !== payload.return_batches ? raw?.return_batches : null,
    ];
    merchantReturnSources.forEach((arr) => {
      if (Array.isArray(arr)) {
        arr.forEach((item) => {
          const normalized = normalizeMerchantReturnBatch(item);
          if (!normalized) return;
          const key = `${normalized.batchId}-${normalized.batchCode}`;
          if (!seenMerchantReturnKeys.has(key)) {
            seenMerchantReturnKeys.add(key);
            merchantReturnBatches.push(normalized);
          }
        });
      }
    });
  }

  // Merge standalone pickup shipments that belong to an existing pickup batch
  const batchById = new Map<string, ShipmentTask>();
  collected.forEach((tItem) => {
    if (tItem.isPickupBatch && tItem.batchId) {
      batchById.set(tItem.batchId, tItem);
    }
  });

  const mergedTasks: ShipmentTask[] = [];
  collected.forEach((tItem) => {
    if (
      !tItem.isPickupBatch &&
      tItem.category === 'pickup' &&
      tItem.batchId &&
      batchById.has(tItem.batchId)
    ) {
      const parentBatch = batchById.get(tItem.batchId)!;
      const existing = parentBatch.batchShipments ? [...parentBatch.batchShipments] : [];
      // Replace synthetic placeholder if batch had no nested array yet
      const cleaned = existing.filter((w) => w.trackingNumber !== parentBatch.trackingNumber);
      if (!cleaned.some((w) => w.trackingNumber === tItem.trackingNumber)) {
        cleaned.push({
          id: tItem.id,
          trackingNumber: tItem.trackingNumber,
          pieces: tItem.itemsCount || 1,
          recipientName: tItem.batchShipments?.[0]?.recipientName,
          itemsSummary: tItem.itemsSummary,
          notes: tItem.notes,
          statusId: tItem.statusId,
          status: tItem.status,
          received: tItem.statusId === 5 || tItem.status === 'picked_up',
          receivedVia: tItem.receivedVia,
        });
      }
      parentBatch.batchShipments = cleaned;
      parentBatch.shipmentsCount = Math.max(parentBatch.shipmentsCount || 0, cleaned.length);
      return;
    }
    mergedTasks.push(tItem);
  });

  const branchName = extractBranchName(
    payload.courier,
    payload.user,
    payload.profile,
    payload,
    raw?.courier,
    raw?.user,
    raw
  );

  const transferSources = [
    payload.branch_transfers,
    payload.transfer_handoffs,
    payload.transfers,
    payload.branch_transfer_waybills,
    raw?.branch_transfers !== payload.branch_transfers ? raw?.branch_transfers : null,
    raw?.transfer_handoffs !== payload.transfer_handoffs ? raw?.transfer_handoffs : null,
    raw?.transfers !== payload.transfers ? raw?.transfers : null,
  ];

  const transferHandoffs: TransferHandoff[] = [];
  const seenHandoffKeys = new Set<string>();
  let handoffIdx = 0;
  transferSources.forEach((arr) => {
    if (!Array.isArray(arr)) return;
    arr.forEach((h) => {
      const normalized = normalizeTransferHandoff(h, handoffIdx);
      handoffIdx += 1;
      if (!normalized) return;
      const dedupeKey = `${normalized.id}-${normalized.trackingNumber}`;
      if (!seenHandoffKeys.has(dedupeKey) && !seenHandoffKeys.has(normalized.id)) {
        seenHandoffKeys.add(dedupeKey);
        seenHandoffKeys.add(normalized.id);
        transferHandoffs.push(normalized);
      }
    });
  });

  const branchTarget = normalizeBranchTarget(payload.branch_target ?? raw?.branch_target);
  const shouldReturnToBranch = Boolean(
    payload.should_return_to_branch ?? raw?.should_return_to_branch
  );
  const nearBranchSuggestion = Boolean(
    payload.near_branch_suggestion ?? raw?.near_branch_suggestion
  );
  const currencySymbol = extractCurrencySymbol(payload, raw);
  const modeFlags = extractTenantModeFlags(payload, raw, payload.courier, raw?.courier);

  return {
    tasks: mergedTasks,
    merchantReturnBatches,
    transferHandoffs,
    branchTarget,
    shouldReturnToBranch,
    nearBranchSuggestion,
    currencySymbol: currencySymbol || undefined,
    cashCustody:
      payload.cash_custody !== undefined || payload.total_cod !== undefined
        ? toNumber(payload.cash_custody ?? payload.total_cod, 0)
        : undefined,
    completedToday:
      payload.completed_today !== undefined ? toNumber(payload.completed_today, 0) : undefined,
    totalToday: payload.total_today !== undefined ? toNumber(payload.total_today, 0) : undefined,
    branchName: branchName || undefined,
    ...modeFlags,
  };
}

export function normalizeCustodyResponse(raw: AnyRecord): CustodySummary {
  const d = raw?.data ?? raw ?? {};
  const parcelsRaw: AnyRecord[] = Array.isArray(d.parcels)
    ? d.parcels
    : Array.isArray(d.returns)
      ? d.returns
      : Array.isArray(d.pending_parcels)
        ? d.pending_parcels
        : [];

  const pendingParcels: CustodyParcel[] = parcelsRaw
    .filter((p) => {
      const stId = toNullableNumber(p.status_id ?? p.shipment_status_id);
      const rawSt = String(p.status ?? p.transfer_status ?? '').trim().toLowerCase();
      const handoffSt = resolveReturnHandoffStatus(p);
      if (
        handoffSt === 'confirmed' ||
        rawSt === 'completed' ||
        rawSt === 'cancelled' ||
        rawSt === 'canceled' ||
        rawSt === 'closed' ||
        rawSt === 'received_at_branch' ||
        rawSt === 'delivered_to_branch' ||
        rawSt === 'delivered_to_merchant' ||
        rawSt === 'handed_over_to_merchant' ||
        p.received_at_branch === true
      ) {
        return false;
      }
      // Exclude status_id = 4 (awaiting pickup — not yet in custody) and status_id = 6 (already handed to warehouse)
      return stId !== 4 && stId !== 6;
    })
    .map((p, idx) => {
      const stId = toNullableNumber(p.status_id ?? p.shipment_status_id);
      const rawType = String(p.type ?? p.parcel_type ?? p.status ?? 'full_return').toLowerCase();
      const tracking = String(
        p.transfer_code ??
          p.transfer_number ??
          p.tracking_number ??
          p.waybill ??
          p.code ??
          `WS-R-${idx + 1}`
      ).replace(/^#/, '');
      const isTransferParcel =
        rawType.includes('transfer') ||
        rawType.includes('handoff') ||
        rawType.includes('نقل') ||
        Boolean(p.transfer_id || p.branch_transfer_id || p.is_transfer) ||
        tracking.toUpperCase().startsWith('BT-');

      const type: CustodyParcel['type'] = isTransferParcel
        ? 'transfer_received'
        : stId === 5 || rawType.includes('pickup') || rawType.includes('picked')
          ? 'pickup_in_custody'
          : rawType.includes('partial')
            ? 'partial_return'
            : rawType.includes('postpon')
              ? 'postponed'
              : 'full_return';

      const pieces = Math.max(
        1,
        toNumber(
          p.shipments_count ?? p.returned_pieces ?? p.pieces ?? p.items_count,
          1
        )
      );

      const targetBranch = pickNonEmptyString(
        p.target_branch_name,
        p.destination_branch_name,
        p.to_branch_name,
        p.branch_name
      );
      const sourceBranch = pickNonEmptyString(
        p.source_branch_name,
        p.from_branch_name,
        p.origin_branch_name
      );

      const merchantObj = p.merchant && typeof p.merchant === 'object' ? p.merchant : null;
      const returnHandoffStatus = resolveReturnHandoffStatus(p);
      const merchantName = extractMerchantName(p) || undefined;
      const merchantPhone =
        pickNonEmptyString(
          p.merchant_phone,
          p.store_phone,
          p.sender_phone,
          p.pickup_phone,
          p.contact_phone,
          merchantObj?.phone,
          merchantObj?.mobile
        ) || undefined;
      const merchantAddress =
        pickNonEmptyString(
          p.merchant_address,
          p.store_address,
          p.return_address,
          p.pickup_address,
          p.sender_address,
          merchantObj?.address
        ) || undefined;
      const merchantLat = toNullableNumber(
        p.merchant_lat ??
          p.store_lat ??
          p.pickup_lat ??
          p.sender_lat ??
          merchantObj?.lat ??
          merchantObj?.latitude ??
          p.coords?.lat
      );
      const merchantLng = toNullableNumber(
        p.merchant_lng ??
          p.store_lng ??
          p.pickup_lng ??
          p.sender_lng ??
          merchantObj?.lng ??
          merchantObj?.longitude ??
          p.coords?.lng
      );

      return {
        id: String(p.id ?? p.transfer_id ?? tracking),
        shipmentId:
          p.shipment_id !== undefined && p.shipment_id !== null
            ? String(p.shipment_id)
            : !isTransferParcel && p.id !== undefined && p.id !== null
              ? String(p.id)
              : undefined,
        trackingNumber: tracking,
        type,
        typeLabelAr:
          type === 'transfer_received'
            ? 'بوليصة نقل مستلمة — للتسليم إلى الفرع'
            : type === 'pickup_in_custody'
              ? 'بيك أب في عهدتي — مطلوب للمخزن'
              : type === 'partial_return'
                ? 'تسليم جزئي -R'
                : type === 'postponed'
                  ? 'مؤجل بطلب العميل'
                  : 'مرتجع كلي - رفض استلام',
        typeLabelEn:
          type === 'transfer_received'
            ? 'Received Transfer — For Branch Handover'
            : type === 'pickup_in_custody'
              ? 'Pickup In Custody — Warehouse Due'
              : type === 'partial_return'
                ? 'Partial Delivery -R'
                : type === 'postponed'
                  ? 'Postponed'
                  : 'Full Return',
        summaryAr: isTransferParcel
          ? String(
              p.summary ??
                p.reason ??
                `${pieces} شحنة مستلمة${sourceBranch ? ` من ${sourceBranch}` : ''}`
            )
          : String(p.reason ?? p.summary ?? `${pieces} قطعة مطلوب تسليمها للمخزن`),
        summaryEn: isTransferParcel
          ? String(
              p.summary_en ??
                p.reason_en ??
                p.summary ??
                `${pieces} received shipment(s)${sourceBranch ? ` from ${sourceBranch}` : ''}`
            )
          : String(p.reason_en ?? p.reason ?? p.summary ?? `${pieces} piece(s) pending warehouse scan`),
        metaAr: isTransferParcel
          ? String(
              p.meta_ar ??
                (targetBranch ? `مطلوب تسليمها إلى ${targetBranch}` : 'مطلوب تسليمها إلى الفرع')
            )
          : String(p.merchant_name ?? p.customer_name ?? 'فرع العمليات الرئيسي'),
        metaEn: isTransferParcel
          ? String(
              p.meta_en ??
                (targetBranch ? `Pending handover to ${targetBranch}` : 'Pending handover to branch')
            )
          : String(p.merchant_name ?? p.customer_name ?? 'Main Operations Hub'),
        pieces,
        merchantId:
          p.merchant_id !== undefined && p.merchant_id !== null
            ? String(p.merchant_id)
            : merchantObj?.id !== undefined && merchantObj?.id !== null
              ? String(merchantObj.id)
              : undefined,
        merchantName,
        merchantPhone,
        merchantAddress,
        merchantLat,
        merchantLng,
        returnHandoffStatus,
        awaitingMerchantConfirm: returnHandoffStatus === 'pending_merchant_confirm',
        status: p.status ? String(p.status) : undefined,
        statusLabel:
          pickNonEmptyString(p.status_label, p.status_name_ar, p.status_ar) || undefined,
      };
    });

  // Also check explicit transfer arrays returned by custody.php (received_transfers / branch_transfers / transfers)
  const transferSources = [
    d.received_transfers,
    d.branch_transfers,
    d.transfers,
    d.transfer_handoffs,
    raw?.received_transfers !== d.received_transfers ? raw?.received_transfers : null,
    raw?.branch_transfers !== d.branch_transfers ? raw?.branch_transfers : null,
    raw?.transfers !== d.transfers ? raw?.transfers : null,
  ];
  const seenTransferTracking = new Set(pendingParcels.map((p) => p.trackingNumber.toUpperCase()));

  transferSources.forEach((arr) => {
    if (!Array.isArray(arr)) return;
    arr.forEach((tr: AnyRecord, idx: number) => {
      if (!tr || typeof tr !== 'object') return;
      const rawStatus = String(tr.status ?? tr.transfer_status ?? '').trim().toLowerCase();
      if (
        rawStatus === 'completed' ||
        rawStatus === 'cancelled' ||
        rawStatus === 'canceled' ||
        rawStatus === 'closed' ||
        rawStatus === 'received_at_branch' ||
        rawStatus === 'delivered_to_branch' ||
        tr.received_at_branch === true
      ) {
        return;
      }

      const transferId = String(tr.transfer_id ?? tr.branch_transfer_id ?? tr.id ?? idx + 1);
      const tracking = String(
        tr.transfer_code ??
          tr.transfer_number ??
          tr.tracking_number ??
          tr.waybill ??
          tr.code ??
          `BT-${transferId}`
      ).replace(/^#/, '');

      if (seenTransferTracking.has(tracking.toUpperCase())) return;
      seenTransferTracking.add(tracking.toUpperCase());

      const rawList = Array.isArray(tr.shipments)
        ? tr.shipments
        : Array.isArray(tr.waybills)
          ? tr.waybills
          : Array.isArray(tr.tracking_numbers)
            ? tr.tracking_numbers
            : [];
      const count = Math.max(
        1,
        toNumber(tr.shipments_count ?? tr.parcels_count ?? tr.count, rawList.length || 1)
      );
      const waybillPreview = rawList
        .slice(0, 3)
        .map((w: unknown) => {
          if (typeof w === 'string' || typeof w === 'number') return `#${String(w).replace(/^#/, '')}`;
          if (w && typeof w === 'object') {
            const obj = w as AnyRecord;
            const code = pickNonEmptyString(obj.tracking_number, obj.waybill, obj.code);
            return code ? `#${code.replace(/^#/, '')}` : '';
          }
          return '';
        })
        .filter(Boolean)
        .join('، ');

      const sourceBranch = pickNonEmptyString(
        tr.from_branch_name,
        tr.source_branch_name,
        tr.origin_branch_name,
        tr.from_branch?.name
      );
      const targetBranch = pickNonEmptyString(
        tr.target_branch_name,
        tr.destination_branch_name,
        tr.to_branch_name,
        tr.branch_name,
        tr.target_branch?.name,
        tr.to_branch?.name
      );

      pendingParcels.unshift({
        id: `transfer-custody-${transferId}`,
        trackingNumber: tracking,
        type: 'transfer_received',
        typeLabelAr: 'بوليصة نقل مستلمة — للتسليم إلى الفرع',
        typeLabelEn: 'Received Transfer — For Branch Handover',
        summaryAr: `${count} شحنة مستلمة${waybillPreview ? ` (${waybillPreview})` : ''}`,
        summaryEn: `${count} received shipment(s)${waybillPreview ? ` (${waybillPreview})` : ''}`,
        metaAr: `${sourceBranch ? `من ${sourceBranch} • ` : ''}للتسليم إلى ${targetBranch || 'الفرع'}`,
        metaEn: `${sourceBranch ? `From ${sourceBranch} • ` : ''}Handover to ${targetBranch || 'Branch'}`,
        pieces: count,
      });
    });
  });

  const totalCash = toNumber(d.total_cod_cash ?? d.cash_custody ?? d.total_cash ?? d.cod_due, 0);

  const rawPayoutBatches: AnyRecord[] = Array.isArray(d.merchant_payout_batches)
    ? d.merchant_payout_batches
    : Array.isArray(d.payout_batches)
      ? d.payout_batches
      : Array.isArray(d.merchant_payouts)
        ? d.merchant_payouts
        : Array.isArray(raw?.merchant_payout_batches)
          ? raw.merchant_payout_batches
          : [];

  const merchantPayoutBatches: MerchantPayoutBatch[] = rawPayoutBatches
    .filter((b) => {
      const s = String(b.status ?? '').toLowerCase();
      const sId = toNullableNumber(b.status_id);
      return (
        sId !== 8 &&
        s !== 'delivered' &&
        s !== 'delivered_to_merchant' &&
        s !== 'handed_over_to_merchant' &&
        s !== 'completed'
      );
    })
    .map((b, idx) => {
      const batchId = String(b.batch_id ?? b.return_batch_id ?? b.id ?? idx + 1);
      const batchCode = String(
        b.batch_code ?? b.code ?? b.reference ?? `RB-${batchId}`
      ).replace(/^#/, '');
      const amount = Math.max(
        0,
        toNumber(
          b.cash_to_merchant ?? b.amount ?? b.payout_amount ?? b.cash_amount ?? b.cash_due,
          0
        )
      );
      return {
        id: String(b.id ?? `mpb-${batchId}`),
        batchId,
        batchCode,
        merchantId:
          b.merchant_id !== undefined && b.merchant_id !== null
            ? String(b.merchant_id)
            : undefined,
        merchantName: extractMerchantName(b) || 'تاجر',
        merchantPhone:
          pickNonEmptyString(b.merchant_phone, b.phone, b.contact_phone) || undefined,
        amount,
        shipmentsCount: Math.max(
          0,
          toNumber(b.shipments_count ?? b.orders_count ?? b.returns_count ?? b.count, 0)
        ),
        status: b.status ? String(b.status) : undefined,
      };
    })
    .filter((b) => b.amount > 0);

  const sumPayoutBatches = merchantPayoutBatches.reduce((sum, b) => sum + b.amount, 0);
  const explicitPayoutTotal =
    d.merchant_payout_custody_total ??
    d.merchant_payout_total ??
    d.payout_custody_total ??
    d.cash_to_merchants_total ??
    raw?.merchant_payout_custody_total;
  const merchantPayoutCustodyTotal =
    explicitPayoutTotal !== undefined && explicitPayoutTotal !== null
      ? Math.max(0, toNumber(explicitPayoutTotal, 0))
      : sumPayoutBatches;

  const currencySymbol = extractCurrencySymbol(d, raw);

  return {
    totalCodCash: totalCash,
    merchantPayoutCustodyTotal,
    merchantPayoutBatches,
    currencySymbol: currencySymbol || undefined,
    shiftLabelAr: String(d.shift_label ?? DEMO_CUSTODY.shiftLabelAr),
    shiftLabelEn: String(d.shift_label_en ?? DEMO_CUSTODY.shiftLabelEn),
    successfulOrders: toNumber(d.successful_orders ?? d.delivered_count, 0),
    electronicPaidAmount: toNumber(d.electronic_paid ?? d.prepaid_total, 0),
    shippingFeesAmount: toNumber(d.shipping_fees ?? d.delivery_fees, 0),
    deadlineTimeAr: String(d.deadline_time ?? DEMO_CUSTODY.deadlineTimeAr),
    deadlineTimeEn: String(d.deadline_time_en ?? DEMO_CUSTODY.deadlineTimeEn),
    masterBarcode: String(
      d.master_barcode ?? `MASTER-EOD-${Math.round(totalCash)}-${pendingParcels.length}P`
    ),
    shiftNumber: String(d.shift_number ?? DEMO_CUSTODY.shiftNumber),
    lastUpdatedAr: 'تم التحديث الآن',
    lastUpdatedEn: 'Updated just now',
    pendingParcels,
  };
}
