import {
  ActiveRouteStop,
  ActiveRouteSummary,
  DispatchOffer,
  DispatchOfferOrderItem,
  DispatchOfferType,
  LocationAccuracyLevel,
  ShipmentTask,
} from '../types/courier';
import { normalizeFinancialRoutingMode } from './deliveryAdapters';
import { extractNeighborhoodName } from './apiAdapters';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export function isValidCoordPair(lat: unknown, lng: unknown): lat is number {
  const nLat = toFiniteNumber(lat);
  const nLng = toFiniteNumber(lng);
  if (nLat === null || nLng === null) return false;
  if (Math.abs(nLat) > 90 || Math.abs(nLng) > 180) return false;
  // Treat exact (0, 0) as missing database coordinate (null island)
  if (Math.abs(nLat) < 0.0001 && Math.abs(nLng) < 0.0001) return false;
  return true;
}

function toCoordPair(rawLat: unknown, rawLng: unknown): { lat: number | null; lng: number | null } {
  const lat = toFiniteNumber(rawLat);
  const lng = toFiniteNumber(rawLng);
  if (!isValidCoordPair(lat, lng)) return { lat: null, lng: null };
  return { lat, lng };
}

function pickStr(...candidates: unknown[]): string {
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return '';
}

function formatItemsContent(rawItems: unknown): string {
  if (typeof rawItems === 'string') return rawItems.trim();
  if (!Array.isArray(rawItems) || rawItems.length === 0) return '';
  const parts: string[] = [];
  for (const entry of rawItems) {
    if (typeof entry === 'string' && entry.trim()) {
      parts.push(entry.trim());
    } else if (entry && typeof entry === 'object') {
      const obj = entry as AnyRecord;
      const name = pickStr(
        obj.name,
        obj.title,
        obj.product_name,
        obj.item_name,
        obj.description,
        obj.summary
      );
      const qty = toFiniteNumber(obj.qty ?? obj.quantity ?? obj.count);
      if (name) {
        parts.push(qty && qty > 1 ? `${qty}× ${name}` : name);
      }
    }
  }
  return parts.join('، ');
}

function parseOfferExpiry(raw: AnyRecord): { expiresAtMs: number; ttlSeconds: number } {
  const now = Date.now();
  const explicitRemaining = toFiniteNumber(
    raw.remaining_seconds ??
      raw.seconds_left ??
      raw.ttl_seconds ??
      raw.expires_in ??
      raw.expires_in_seconds ??
      raw.timeout_seconds
  );
  const rawTotalTtl = toFiniteNumber(
    raw.ttl_seconds ?? raw.offer_ttl_seconds ?? raw.timeout_seconds ?? explicitRemaining
  );

  const rawExpiresAt = raw.expires_at ?? raw.expire_at ?? raw.expiry_at ?? raw.deadline_at;
  if (rawExpiresAt !== undefined && rawExpiresAt !== null && rawExpiresAt !== '') {
    let parsedMs: number | null = null;
    if (typeof rawExpiresAt === 'number' && Number.isFinite(rawExpiresAt)) {
      parsedMs = rawExpiresAt < 1e12 ? rawExpiresAt * 1000 : rawExpiresAt;
    } else if (typeof rawExpiresAt === 'string') {
      const numeric = Number(rawExpiresAt);
      if (Number.isFinite(numeric)) {
        parsedMs = numeric < 1e12 ? numeric * 1000 : numeric;
      } else {
        const dt = Date.parse(rawExpiresAt.replace(' ', 'T'));
        if (!Number.isNaN(dt)) parsedMs = dt;
      }
    }
    if (parsedMs !== null) {
      const diffSec = Math.max(0, Math.round((parsedMs - now) / 1000));
      return {
        expiresAtMs: parsedMs,
        ttlSeconds: Math.max(rawTotalTtl && rawTotalTtl > 0 ? Math.round(rawTotalTtl) : diffSec, 1),
      };
    }
  }

  const seconds = explicitRemaining !== null ? Math.max(0, explicitRemaining) : 30;
  return {
    expiresAtMs: now + seconds * 1000,
    ttlSeconds: Math.max(rawTotalTtl && rawTotalTtl > 0 ? Math.round(rawTotalTtl) : seconds, 1),
  };
}

function normalizeOfferType(raw: AnyRecord): DispatchOfferType {
  const rawFlag =
    raw.is_addon ??
    raw.is_en_route ??
    raw.is_in_route ??
    raw.in_same_route ??
    raw.same_route ??
    raw.is_append;
  if (rawFlag === true || rawFlag === 1 || rawFlag === '1' || rawFlag === 'true') {
    return 'addon';
  }
  const typeText = pickStr(raw.offer_type, raw.type, raw.kind, raw.dispatch_type).toLowerCase();
  if (
    typeText.includes('addon') ||
    typeText.includes('add_on') ||
    typeText.includes('en_route') ||
    typeText.includes('same_route') ||
    typeText.includes('append') ||
    typeText.includes('route_add') ||
    typeText.includes('extra')
  ) {
    return 'addon';
  }
  return 'new';
}

function normalizeOfferOrder(item: AnyRecord, idx: number): DispatchOfferOrderItem {
  const id = pickStr(item.shipment_id, item.order_id, item.id, `order-${idx}`);
  const itemsSummary =
    pickStr(
      item.items_summary,
      item.order_contents,
      item.contents,
      item.order_summary,
      item.description,
      item.product_summary,
      item.notes
    ) || formatItemsContent(item.items ?? item.products);
  const codAmount =
    toFiniteNumber(item.cod_amount ?? item.cod ?? item.total_amount ?? item.price ?? item.amount) ?? 0;
  const itemsCount =
    toFiniteNumber(item.items_count ?? item.pieces ?? item.quantity) ?? undefined;

  return {
    id,
    trackingNumber: pickStr(item.tracking_number, item.waybill_number, item.code) || undefined,
    customerName: pickStr(item.customer_name, item.recipient_name, item.receiver_name) || undefined,
    address: pickStr(item.address, item.delivery_address, item.customer_address) || undefined,
    itemsSummary: itemsSummary || undefined,
    codAmount,
    itemsCount: itemsCount ?? undefined,
  };
}

export function normalizeDispatchOffersResponse(raw: unknown): DispatchOffer[] {
  if (!raw || typeof raw !== 'object') return [];
  const root = raw as AnyRecord;
  const data = root.data ?? root;

  let list: unknown[] = [];
  if (Array.isArray(data)) {
    list = data;
  } else if (data && typeof data === 'object') {
    const d = data as AnyRecord;
    if (Array.isArray(d.offers)) {
      list = d.offers;
    } else if (Array.isArray(d.dispatch_offers)) {
      list = d.dispatch_offers;
    } else if (Array.isArray(d.items)) {
      list = d.items;
    } else if (d.offer && typeof d.offer === 'object') {
      list = [d.offer];
    } else if (Array.isArray(root.offers)) {
      list = root.offers;
    } else if (root.offer && typeof root.offer === 'object') {
      list = [root.offer];
    } else if (d.offer_id !== undefined || d.dispatch_offer_id !== undefined) {
      list = [d];
    }
  }

  const normalized: DispatchOffer[] = [];

  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    if (!entry || typeof entry !== 'object') continue;
    const o = entry as AnyRecord;
    const id = pickStr(o.offer_id, o.dispatch_offer_id, o.id);
    if (!id) continue;

    const merchantObj = o.merchant && typeof o.merchant === 'object' ? (o.merchant as AnyRecord) : {};
    const rawOrders = Array.isArray(o.orders)
      ? o.orders
      : Array.isArray(o.shipments)
        ? o.shipments
        : [];
    const orders = rawOrders
      .filter((x): x is AnyRecord => Boolean(x && typeof x === 'object'))
      .map((x, idx) => normalizeOfferOrder(x, idx));

    const ordersCount = Math.max(
      1,
      toFiniteNumber(o.orders_count ?? o.shipments_count ?? o.stops_count ?? o.count) ??
        orders.length ??
        1
    );

    const directSummary =
      pickStr(
        o.items_summary,
        o.order_summary,
        o.contents_summary,
        o.order_contents,
        o.contents,
        o.summary,
        o.description
      ) || formatItemsContent(o.items ?? o.products);

    const ordersSummaryFallback = orders
      .map((ord) => ord.itemsSummary)
      .filter((s): s is string => Boolean(s))
      .slice(0, 3)
      .join(' • ');

    const totalCodFromOrders = orders.reduce((sum, ord) => sum + (ord.codAmount || 0), 0);
    const totalCod =
      toFiniteNumber(
        o.total_cod ?? o.cod_total ?? o.total_cod_amount ?? o.total_amount ?? o.cod_amount
      ) ?? totalCodFromOrders;

    const shipmentIds: string[] = [];
    if (Array.isArray(o.shipment_ids)) {
      o.shipment_ids.forEach((sid) => {
        const s = pickStr(sid);
        if (s) shipmentIds.push(s);
      });
    } else if (o.shipment_id !== undefined && o.shipment_id !== null && o.shipment_id !== '') {
      shipmentIds.push(String(o.shipment_id));
    }
    orders.forEach((ord) => {
      if (ord.id && !shipmentIds.includes(ord.id)) shipmentIds.push(ord.id);
    });

    const { expiresAtMs, ttlSeconds } = parseOfferExpiry(o);
    const maxGapKm =
      toFiniteNumber(
        o.max_gap_km ??
          o.max_distance_between_orders_km ??
          o.max_order_gap_km ??
          o.cluster_radius_km
      ) ?? 10;

    const firstRawOrder =
      rawOrders.find((x): x is AnyRecord => Boolean(x && typeof x === 'object')) || {};
    const generalArea = pickStr(
      o.general_area,
      o.area_name,
      o.zone_name,
      o.district,
      o.region,
      o.city,
      o.governorate,
      merchantObj.area_name,
      merchantObj.zone_name,
      merchantObj.city,
      firstRawOrder.general_area,
      firstRawOrder.area_name,
      firstRawOrder.zone_name,
      firstRawOrder.district,
      firstRawOrder.city
    );

    normalized.push({
      id,
      offerType: normalizeOfferType(o),
      offerTypeLabel: pickStr(o.offer_type_label, o.badge_label, o.type_label) || undefined,
      merchantName: pickStr(
        o.merchant_name,
        o.store_name,
        o.pickup_name,
        o.sender_name,
        merchantObj.name,
        merchantObj.store_name
      ),
      merchantAddress: pickStr(
        o.merchant_address,
        o.pickup_address,
        o.store_address,
        o.sender_address,
        merchantObj.address
      ),
      merchantLat: toFiniteNumber(
        o.merchant_lat ?? o.pickup_lat ?? o.store_lat ?? merchantObj.lat ?? merchantObj.latitude
      ),
      merchantLng: toFiniteNumber(
        o.merchant_lng ?? o.pickup_lng ?? o.store_lng ?? merchantObj.lng ?? merchantObj.longitude
      ),
      distanceToMerchantKm: toFiniteNumber(
        o.distance_to_merchant_km ??
          o.merchant_distance_km ??
          o.pickup_distance_km ??
          o.distance_km
      ),
      generalArea: generalArea || undefined,
      ordersCount,
      itemsSummary: directSummary || ordersSummaryFallback,
      totalCod,
      maxGapKm: maxGapKm > 0 ? maxGapKm : 10,
      expiresAtMs,
      ttlSeconds,
      currencySymbol: pickStr(o.currency_symbol, o.currency, root.currency_symbol) || undefined,
      financialRoutingMode:
        o.financial_routing_mode ?? o.routing_mode ?? root.financial_routing_mode
          ? normalizeFinancialRoutingMode(
              o.financial_routing_mode ?? o.routing_mode ?? root.financial_routing_mode
            )
          : undefined,
      shipmentIds,
      orders,
    });
  }

  return normalized;
}

export function normalizeLocationAccuracy(raw: AnyRecord): LocationAccuracyLevel {
  const token = pickStr(
    raw.location_accuracy,
    raw.coord_accuracy,
    raw.coordinates_accuracy,
    raw.geo_accuracy,
    raw.location_precision,
    raw.pin_accuracy,
    raw.accuracy_level,
    raw.location_source
  ).toLowerCase();

  if (token) {
    if (
      token.includes('exact') ||
      token.includes('precise') ||
      token.includes('gps') ||
      token.includes('pin') ||
      token.includes('street') ||
      token.includes('high') ||
      token.includes('دقيق')
    ) {
      return 'exact';
    }
    if (
      token.includes('gov') ||
      token.includes('province') ||
      token.includes('state') ||
      token.includes('low') ||
      token.includes('fallback') ||
      token.includes('محافظة') ||
      token.includes('city_center')
    ) {
      return 'governorate';
    }
    if (
      token.includes('area') ||
      token.includes('district') ||
      token.includes('neighborhood') ||
      token.includes('zone') ||
      token.includes('region') ||
      token.includes('approx') ||
      token.includes('medium') ||
      token.includes('منطقة') ||
      token.includes('city')
    ) {
      return 'area';
    }
  }

  if (raw.is_exact_location === true || raw.is_exact_location === 1 || raw.is_exact_location === '1') {
    return 'exact';
  }
  if (raw.is_approx_location === true || raw.is_approx_location === 1 || raw.is_approx_location === '1') {
    return 'area';
  }

  const hasCoords =
    toFiniteNumber(raw.lat ?? raw.latitude ?? raw.customer_lat) !== null &&
    toFiniteNumber(raw.lng ?? raw.longitude ?? raw.customer_lng) !== null;
  return hasCoords ? 'exact' : 'governorate';
}

export function normalizeActiveRouteResponse(raw: unknown): ActiveRouteSummary {
  const empty: ActiveRouteSummary = {
    totalStops: 0,
    completedStops: 0,
    remainingStops: 0,
    totalDistanceKm: null,
    totalCod: 0,
    stops: [],
  };

  if (!raw || typeof raw !== 'object') return empty;
  const root = raw as AnyRecord;
  const data = root.data && typeof root.data === 'object' ? (root.data as AnyRecord) : root;
  const routeObj = data.route && typeof data.route === 'object' ? (data.route as AnyRecord) : data;

  const rawStops = Array.isArray(routeObj.stops)
    ? routeObj.stops
    : Array.isArray(data.stops)
      ? data.stops
      : Array.isArray(root.stops)
        ? root.stops
        : Array.isArray(routeObj.orders)
          ? routeObj.orders
          : Array.isArray(routeObj.shipments)
            ? routeObj.shipments
            : Array.isArray(data)
              ? data
              : [];

  const currencySymbol =
    pickStr(routeObj.currency_symbol, data.currency_symbol, root.currency_symbol) || undefined;

  const stops: ActiveRouteStop[] = [];

  for (let i = 0; i < rawStops.length; i += 1) {
    const entry = rawStops[i];
    if (!entry || typeof entry !== 'object') continue;
    const s = entry as AnyRecord;
    const shipmentObj =
      s.shipment && typeof s.shipment === 'object' ? (s.shipment as AnyRecord) : {};

    const shipmentId = pickStr(
      s.shipment_id,
      shipmentObj.shipment_id,
      shipmentObj.id,
      s.order_id,
      s.id,
      `stop-${i + 1}`
    );
    const id = pickStr(s.stop_id, s.id, shipmentId);
    const trackingNumber = pickStr(
      s.tracking_number,
      s.waybill_number,
      shipmentObj.tracking_number,
      s.code,
      shipmentId
    );
    const stopOrder = Math.max(
      1,
      toFiniteNumber(s.stop_order ?? s.sequence ?? s.order_index ?? s.step ?? s.position) ?? i + 1
    );

    const rawType = pickStr(s.stop_type, s.type, s.task_type, s.kind).toLowerCase();
    const stopType: 'pickup' | 'delivery' | 'return' =
      rawType.includes('pickup') || rawType.includes('merchant_pick')
        ? 'pickup'
        : rawType.includes('return')
          ? 'return'
          : 'delivery';

    const status = pickStr(s.stop_status, s.status, shipmentObj.status, 'pending').toLowerCase();
    const statusId = toFiniteNumber(s.status_id ?? shipmentObj.status_id);
    const statusLabel = pickStr(s.status_label, s.status_ar, shipmentObj.status_label) || undefined;
    const isCompleted =
      s.is_completed === true ||
      s.is_completed === 1 ||
      s.completed === true ||
      status === 'completed' ||
      status === 'delivered' ||
      status === 'done' ||
      status === 'full_return' ||
      status === 'cancelled' ||
      (stopType === 'pickup' && (status === 'picked_up' || statusId === 5)) ||
      (statusId !== null && [8, 9, 10, 11].includes(statusId));

    // Safely parse Customer Destination coordinates (dest_lat/lng, receiver_lat/lng, delivery_lat/lng, dropoff_lat/lng, lat/lng)
    const customerCoords = toCoordPair(
      s.dest_lat ??
        s.receiver_lat ??
        s.delivery_lat ??
        s.dropoff_lat ??
        s.customer_lat ??
        shipmentObj.dest_lat ??
        shipmentObj.receiver_lat ??
        shipmentObj.delivery_lat ??
        shipmentObj.customer_lat ??
        (stopType !== 'pickup' ? s.lat ?? s.latitude ?? shipmentObj.lat : null),
      s.dest_lng ??
        s.receiver_lng ??
        s.delivery_lng ??
        s.dropoff_lng ??
        s.customer_lng ??
        shipmentObj.dest_lng ??
        shipmentObj.receiver_lng ??
        shipmentObj.delivery_lng ??
        shipmentObj.customer_lng ??
        (stopType !== 'pickup' ? s.lng ?? s.longitude ?? shipmentObj.lng : null)
    );
    const lat = customerCoords.lat;
    const lng = customerCoords.lng;
    const locationAccuracy = normalizeLocationAccuracy(s);

    const codAmount =
      toFiniteNumber(
        s.cod_amount ??
          s.total_to_collect ??
          s.price ??
          s.total_amount ??
          s.amount ??
          shipmentObj.cod_amount ??
          shipmentObj.total_to_collect
      ) ?? 0;
    const orderValue =
      toFiniteNumber(
        s.order_value ??
          s.order_amount ??
          s.subtotal ??
          s.sub_total ??
          s.product_price ??
          s.items_price ??
          s.goods_value ??
          s.package_value ??
          shipmentObj.order_value ??
          shipmentObj.subtotal ??
          shipmentObj.product_price
      ) ?? undefined;
    const shippingFee =
      toFiniteNumber(
        s.shipping_fee ??
          s.shipping_fees ??
          s.delivery_fee ??
          s.shipping_cost ??
          s.delivery_cost ??
          shipmentObj.shipping_fee ??
          shipmentObj.delivery_fee
      ) ?? undefined;
    const isPrepaid =
      s.is_prepaid === true ||
      s.is_prepaid === 1 ||
      s.payment_status === 'paid' ||
      (codAmount <= 0 &&
        (pickStr(s.payment_method, shipmentObj.payment_method).toLowerCase().includes('prepaid') ||
          pickStr(s.payment_method, shipmentObj.payment_method).toLowerCase().includes('online')));

    const itemsSummary =
      pickStr(
        s.items_summary,
        s.order_contents,
        s.contents,
        s.order_description,
        s.description,
        s.product_summary,
        shipmentObj.items_summary,
        shipmentObj.description
      ) || formatItemsContent(s.items ?? s.products ?? shipmentObj.items);

    const itemsCount = Math.max(
      1,
      toFiniteNumber(s.items_count ?? s.pieces ?? s.quantity ?? shipmentObj.pieces) ?? 1
    );

    const customerName = pickStr(
      s.customer_name,
      s.recipient_name,
      s.receiver_name,
      s.contact_name,
      shipmentObj.customer_name,
      shipmentObj.receiver_name
    );
    const customerPhone = pickStr(
      s.customer_phone,
      s.receiver_phone,
      s.recipient_phone,
      s.receiver_mobile,
      s.phone,
      s.mobile,
      shipmentObj.customer_phone,
      shipmentObj.receiver_phone,
      shipmentObj.recipient_phone
    );
    const rawCustomerAltPhone = pickStr(
      s.customer_alt_phone,
      s.receiver_alt_phone,
      s.receiver_phone_2,
      s.customer_phone_2,
      s.alt_phone,
      s.alternate_phone,
      s.secondary_phone,
      s.phone_2,
      s.phone2,
      s.other_phone,
      s.extra_phone,
      shipmentObj.alt_phone,
      shipmentObj.secondary_phone,
      shipmentObj.receiver_phone_2
    );
    const customerAltPhone =
      rawCustomerAltPhone && rawCustomerAltPhone !== customerPhone
        ? rawCustomerAltPhone
        : undefined;

    const merchantObj =
      s.merchant && typeof s.merchant === 'object' ? (s.merchant as AnyRecord) : {};
    const storeObj =
      s.store && typeof s.store === 'object' ? (s.store as AnyRecord) : {};
    const senderObj =
      s.sender && typeof s.sender === 'object' ? (s.sender as AnyRecord) : {};
    const pickupCoordsObj =
      s.pickup_coords && typeof s.pickup_coords === 'object'
        ? (s.pickup_coords as AnyRecord)
        : {};
    const merchantCoordsObj =
      s.merchant_coords && typeof s.merchant_coords === 'object'
        ? (s.merchant_coords as AnyRecord)
        : {};

    const merchantName = pickStr(
      s.merchant_name,
      s.store_name,
      s.pickup_name,
      s.sender_name,
      s.company_name,
      s.business_name,
      s.merchant_company_name,
      merchantObj.name,
      merchantObj.store_name,
      merchantObj.company_name,
      merchantObj.business_name,
      storeObj.name,
      storeObj.store_name,
      senderObj.name,
      senderObj.store_name,
      senderObj.company_name,
      shipmentObj.merchant_name,
      shipmentObj.store_name,
      shipmentObj.sender_name,
      routeObj.merchant_name,
      routeObj.store_name,
      routeObj.sender_name,
      data.merchant_name,
      data.store_name
    );
    const merchantAddress = pickStr(
      s.pickup_address,
      s.merchant_address,
      s.store_address,
      s.sender_address,
      merchantObj.address,
      storeObj.address,
      senderObj.address,
      shipmentObj.pickup_address,
      shipmentObj.merchant_address,
      shipmentObj.store_address,
      shipmentObj.sender_address,
      routeObj.pickup_address,
      routeObj.merchant_address,
      routeObj.store_address,
      routeObj.sender_address,
      data.pickup_address,
      data.merchant_address,
      stopType === 'pickup' ? s.address : ''
    );
    const merchantPhone = pickStr(
      s.merchant_phone,
      s.store_phone,
      s.pickup_phone,
      s.sender_phone,
      s.merchant_mobile,
      s.store_mobile,
      s.sender_mobile,
      merchantObj.phone,
      merchantObj.mobile,
      merchantObj.store_phone,
      merchantObj.contact_phone,
      storeObj.phone,
      storeObj.mobile,
      senderObj.phone,
      senderObj.mobile,
      shipmentObj.merchant_phone,
      shipmentObj.store_phone,
      shipmentObj.pickup_phone,
      shipmentObj.sender_phone,
      routeObj.merchant_phone,
      routeObj.store_phone,
      routeObj.pickup_phone,
      routeObj.sender_phone,
      data.merchant_phone,
      data.store_phone,
      data.pickup_phone,
      data.sender_phone,
      stopType === 'pickup' ? s.phone : '',
      stopType === 'pickup' ? s.mobile : ''
    );
    // Safely parse Merchant Pickup coordinates (merchant_lat/lng, pickup_lat/lng, store_*, sender_*, nested objects)
    const merchantCoords = toCoordPair(
      s.merchant_lat ??
        s.pickup_lat ??
        s.store_lat ??
        s.sender_lat ??
        s.origin_lat ??
        merchantObj.lat ??
        merchantObj.latitude ??
        storeObj.lat ??
        storeObj.latitude ??
        senderObj.lat ??
        senderObj.latitude ??
        pickupCoordsObj.lat ??
        pickupCoordsObj.latitude ??
        merchantCoordsObj.lat ??
        merchantCoordsObj.latitude ??
        shipmentObj.merchant_lat ??
        shipmentObj.pickup_lat ??
        shipmentObj.store_lat ??
        shipmentObj.sender_lat ??
        routeObj.merchant_lat ??
        routeObj.pickup_lat ??
        routeObj.store_lat ??
        routeObj.sender_lat ??
        data.merchant_lat ??
        data.pickup_lat ??
        data.store_lat ??
        data.sender_lat ??
        (stopType === 'pickup' ? s.lat ?? s.latitude : null),
      s.merchant_lng ??
        s.merchant_lon ??
        s.pickup_lng ??
        s.pickup_lon ??
        s.store_lng ??
        s.store_lon ??
        s.sender_lng ??
        s.sender_lon ??
        s.origin_lng ??
        s.origin_lon ??
        merchantObj.lng ??
        merchantObj.lon ??
        merchantObj.longitude ??
        storeObj.lng ??
        storeObj.lon ??
        storeObj.longitude ??
        senderObj.lng ??
        senderObj.lon ??
        senderObj.longitude ??
        pickupCoordsObj.lng ??
        pickupCoordsObj.lon ??
        pickupCoordsObj.longitude ??
        merchantCoordsObj.lng ??
        merchantCoordsObj.lon ??
        merchantCoordsObj.longitude ??
        shipmentObj.merchant_lng ??
        shipmentObj.pickup_lng ??
        shipmentObj.store_lng ??
        shipmentObj.sender_lng ??
        routeObj.merchant_lng ??
        routeObj.pickup_lng ??
        routeObj.store_lng ??
        routeObj.sender_lng ??
        data.merchant_lng ??
        data.pickup_lng ??
        data.store_lng ??
        data.sender_lng ??
        (stopType === 'pickup' ? s.lng ?? s.lon ?? s.longitude : null)
    );
    const merchantLat = merchantCoords.lat;
    const merchantLng = merchantCoords.lng;
    const merchantDistanceKm = toFiniteNumber(
      s.distance_to_merchant_km ??
        s.merchant_distance_km ??
        s.pickup_distance_km ??
        (stopType === 'pickup' ? s.distance_km : null)
    );
    const pickedUpFlag =
      s.picked_up === true ||
      s.picked_up === 1 ||
      s.picked_up === '1' ||
      s.is_picked_up === true ||
      s.is_picked_up === 1 ||
      s.picked_up_from_merchant === true ||
      s.picked_up_from_merchant === 1 ||
      Boolean(s.picked_up_at) ||
      Boolean(shipmentObj.picked_up_at);
    const isExplicitlyAssignedBeforePickup =
      status === 'assigned' ||
      status === 'accepted' ||
      status === 'pending_pickup' ||
      status === 'awaiting_pickup' ||
      status === 'heading_to_merchant' ||
      status === 'en_route_to_merchant' ||
      status === 'ready_for_pickup' ||
      statusId === 4;
    const isPickedUpFromMerchant =
      pickedUpFlag ||
      isCompleted ||
      (!isExplicitlyAssignedBeforePickup &&
        (status === 'picked_up' ||
          status === 'out_for_delivery' ||
          status === 'in_transit' ||
          status === 'on_the_way' ||
          status === 'en_route_to_customer' ||
          status === 'heading_to_customer' ||
          status === 'partial_return' ||
          (statusId !== null && [5, 7, 8, 9, 10, 11].includes(statusId))));

    const address = pickStr(
      s.address,
      s.delivery_address,
      s.customer_address,
      s.full_address,
      shipmentObj.address
    );
    const district = pickStr(
      s.general_area,
      s.district,
      s.area_name,
      s.zone_name,
      s.city,
      s.governorate,
      shipmentObj.city
    );
    const neighborhoodName = extractNeighborhoodName(s, shipmentObj) || undefined;
    const stopCurrency = pickStr(s.currency_symbol, s.currency, currencySymbol) || undefined;
    const notes = pickStr(s.notes, s.delivery_notes, shipmentObj.notes) || undefined;
    const distanceFromPrevKm = toFiniteNumber(
      s.distance_from_prev_km ??
        s.leg_distance_km ??
        s.prev_distance_km ??
        s.distance_from_previous_km ??
        s.distance_km
    );

    const shipmentTask: ShipmentTask = {
      id: shipmentId,
      trackingNumber,
      category: stopType === 'pickup' ? 'pickup' : stopType === 'return' ? 'returns' : 'delivery',
      status,
      statusId: statusId ?? null,
      statusLabel,
      customerName: customerName || merchantName || trackingNumber,
      customerPhone,
      customerAltPhone,
      address,
      district,
      neighborhoodName,
      lat,
      lng,
      distanceKm: distanceFromPrevKm,
      isApproxLocation: locationAccuracy !== 'exact',
      currencySymbol: stopCurrency,
      codAmount,
      orderValue,
      shippingFee,
      isPrepaid,
      merchantName,
      merchantAddress: merchantAddress || undefined,
      merchantPhone: merchantPhone || undefined,
      merchantLat,
      merchantLng,
      itemsSummary,
      itemsCount,
      notes,
    };

    const parseMs = (val: unknown): number | null => {
      if (val === null || val === undefined || val === '') return null;
      if (typeof val === 'number' && Number.isFinite(val)) return val < 1e12 ? val * 1000 : val;
      if (typeof val === 'string') {
        const dt = Date.parse(val.trim().replace(' ', 'T'));
        return Number.isNaN(dt) ? null : dt;
      }
      return null;
    };

    stops.push({
      id,
      shipmentId,
      trackingNumber,
      stopOrder,
      stopType,
      customerName: customerName || merchantName || trackingNumber,
      customerPhone,
      customerAltPhone,
      merchantName,
      merchantAddress: merchantAddress || undefined,
      merchantPhone: merchantPhone || undefined,
      merchantLat,
      merchantLng,
      merchantDistanceKm,
      isPickedUpFromMerchant,
      acceptedAtMs: parseMs(s.accepted_at ?? s.assigned_at ?? shipmentObj.assigned_at),
      arrivedMerchantAtMs: parseMs(s.arrived_merchant_at ?? s.merchant_arrived_at ?? s.waiting_started_at),
      paidOutOfPocketAmount: toFiniteNumber(s.paid_out_of_pocket_amount ?? shipmentObj.paid_out_of_pocket_amount) ?? undefined,
      createdAt: pickStr(s.created_at, s.assigned_at, shipmentObj.created_at) || undefined,
      completedAt: pickStr(s.completed_at, s.delivered_at, shipmentObj.delivered_at) || undefined,
      address,
      district,
      neighborhoodName,
      itemsSummary,
      itemsCount,
      codAmount,
      orderValue,
      shippingFee,
      isPrepaid,
      locationAccuracy,
      distanceFromPrevKm,
      lat,
      lng,
      status,
      statusId: statusId ?? null,
      statusLabel,
      isCompleted,
      currencySymbol: stopCurrency,
      notes,
      shipmentTask,
    });
  }

  stops.sort((a, b) => a.stopOrder - b.stopOrder);

  const completedStops = stops.filter((s) => s.isCompleted).length;
  const remainingStops = stops.length - completedStops;
  const totalCod =
    toFiniteNumber(routeObj.total_cod ?? data.total_cod) ??
    stops.filter((s) => !s.isCompleted && !s.isPrepaid).reduce((acc, s) => acc + s.codAmount, 0);

  return {
    routeId: pickStr(routeObj.route_id, routeObj.id, data.route_id) || undefined,
    status: pickStr(routeObj.status, data.status) || undefined,
    totalStops: stops.length,
    completedStops,
    remainingStops,
    totalDistanceKm: toFiniteNumber(routeObj.total_distance_km ?? data.total_distance_km),
    totalCod,
    currencySymbol,
    financialRoutingMode:
      routeObj.financial_routing_mode ?? data.financial_routing_mode ?? root.financial_routing_mode
        ? normalizeFinancialRoutingMode(
            routeObj.financial_routing_mode ?? data.financial_routing_mode ?? root.financial_routing_mode
          )
        : undefined,
    stops,
  };
}

export function isTaskActiveForOrders(task: ShipmentTask): boolean {
  const sid = typeof task.statusId === 'number' ? task.statusId : null;
  if (sid === 4 || sid === 5 || sid === 6 || sid === 7) return true;
  if (sid !== null && [8, 9, 10, 11, 12, 13, 14, 15, 16].includes(sid)) return false;

  const statusLower = `${task.status || ''} ${task.statusLabel || ''}`.toLowerCase();
  if (
    statusLower.includes('delivered') ||
    statusLower.includes('full_return') ||
    statusLower.includes('partial_return') ||
    statusLower.includes('cancelled') ||
    statusLower.includes('canceled') ||
    statusLower.includes('completed') ||
    statusLower.includes('returned_to_merchant') ||
    statusLower.includes('postponed') ||
    statusLower.includes('تم التسليم') ||
    statusLower.includes('مرتجع كلي') ||
    statusLower.includes('ملغي') ||
    statusLower.includes('ملغى') ||
    statusLower.includes('مؤجل')
  ) {
    return false;
  }
  if (task.category === 'returns' || task.category === 'merchant_returns') {
    return false;
  }
  return task.category === 'delivery' || task.category === 'pickup';
}

export function isDirectTaskPickedUp(task: ShipmentTask): boolean {
  const sid = typeof task.statusId === 'number' ? task.statusId : null;
  const s = `${task.status || ''} ${task.statusLabel || ''}`.toLowerCase();
  if (
    s.includes('assigned') ||
    s.includes('awaiting_pickup') ||
    s.includes('pending_pickup') ||
    s.includes('heading_to_merchant') ||
    sid === 4
  ) {
    return false;
  }
  if (sid === 7 || sid === 5) return true;
  if (
    s.includes('out_for_delivery') ||
    s.includes('delivering') ||
    s.includes('in_transit') ||
    s.includes('picked_up') ||
    s.includes('خارج للتوصيل') ||
    s.includes('في الطريق') ||
    s.includes('تم الاستلام')
  ) {
    return true;
  }
  return task.category === 'delivery';
}

export function mapDirectTaskToRouteStop(task: ShipmentTask, orderNum: number): ActiveRouteStop {
  const pickedUp = isDirectTaskPickedUp(task);
  const validCoords = isValidCoordPair(task.lat, task.lng);
  const validMerchantCoords = isValidCoordPair(task.merchantLat, task.merchantLng);
  return {
    id: task.id,
    shipmentId: task.id,
    trackingNumber: task.trackingNumber,
    stopOrder: orderNum,
    stopType: pickedUp ? 'delivery' : 'pickup',
    customerName: task.customerName || task.merchantName || '',
    customerPhone: task.customerPhone || '',
    customerAltPhone: task.customerAltPhone,
    merchantName: task.merchantName || '',
    merchantAddress: task.merchantAddress || (!pickedUp ? task.address : undefined),
    merchantPhone: task.merchantPhone || (!pickedUp ? task.customerPhone || undefined : undefined),
    merchantLat: validMerchantCoords
      ? task.merchantLat!
      : !pickedUp && validCoords
        ? task.lat
        : null,
    merchantLng: validMerchantCoords
      ? task.merchantLng!
      : !pickedUp && validCoords
        ? task.lng
        : null,
    isPickedUpFromMerchant: pickedUp,
    createdAt: task.updatedAt,
    address: task.address || '',
    district: task.district || '',
    neighborhoodName: task.neighborhoodName,
    itemsSummary: task.itemsSummary || '',
    itemsCount: task.itemsCount || 1,
    codAmount: task.codAmount || 0,
    orderValue: task.orderValue,
    shippingFee: task.shippingFee,
    isPrepaid: Boolean(task.isPrepaid),
    locationAccuracy: task.isApproxLocation ? 'area' : 'exact',
    distanceFromPrevKm: task.distanceKm ?? null,
    lat: validCoords ? task.lat : null,
    lng: validCoords ? task.lng : null,
    status: task.status,
    statusId: task.statusId ?? null,
    statusLabel: task.statusLabel,
    isCompleted: false,
    currencySymbol: task.currencySymbol,
    notes: task.notes,
    shipmentTask: task,
  };
}

export function mergeActiveRouteAndDirectTasks(
  routeStops: ActiveRouteStop[],
  directTasks?: ShipmentTask[],
  filterCompleted?: (stop: ActiveRouteStop) => boolean
): ActiveRouteStop[] {
  const baseStops = filterCompleted ? routeStops.filter(filterCompleted) : [...routeStops];
  const seenIds = new Set<string>();
  const seenTracking = new Set<string>();
  for (const stop of baseStops) {
    if (stop.shipmentId) seenIds.add(String(stop.shipmentId));
    if (stop.id) seenIds.add(String(stop.id));
    if (stop.trackingNumber) seenTracking.add(stop.trackingNumber.trim().toLowerCase());
  }

  const merged: ActiveRouteStop[] = [...baseStops];
  if (Array.isArray(directTasks) && directTasks.length > 0) {
    for (const task of directTasks) {
      if (!isTaskActiveForOrders(task)) continue;
      const idKey = String(task.id || '');
      const trkKey = (task.trackingNumber || '').trim().toLowerCase();
      if ((idKey && seenIds.has(idKey)) || (trkKey && seenTracking.has(trkKey))) {
        continue;
      }
      if (idKey) seenIds.add(idKey);
      if (trkKey) seenTracking.add(trkKey);
      merged.push(mapDirectTaskToRouteStop(task, merged.length + 1));
    }
  }
  return merged;
}
