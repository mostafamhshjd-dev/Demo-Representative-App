export type Language = 'ar' | 'en';
export type ThemeMode = 'dark' | 'light';
export type ActiveTab = 'tasks' | 'route' | 'map' | 'custody' | 'profile';
export type TaskCategory =
  | 'delivery'
  | 'pickup'
  | 'branch_transfer'
  | 'merchant_returns'
  | 'returns';
export type DeliveryOutcome = 'delivered' | 'partial_return' | 'full_return' | 'postponed';
export type BranchMode = 'single' | 'single_map' | 'multi';
export type ReturnShippingPayer = 'customer' | 'merchant' | 'none';

export interface CourierProfile {
  id: string;
  name: string;
  code: string;
  phone: string;
  zone: string;
  branch: string;
  zoneTag: string;
  vehicle: string;
  shiftLabel: string;
  avatarUrl?: string;
  currencySymbol?: string;
  branchMode?: BranchMode;
  isSingleBranch?: boolean;
  liveMapEnabled?: boolean;
  branchTransferEnabled?: boolean;
  dispatchEnabled?: boolean;
  deliveryRate: number;
  deliveryRateDelta: string;
  completedToday: number;
  totalToday: number;
  rating: number;
  ratingCount: number;
  weeklyCompleted: number;
  weeklyTarget: number;
  weeklyBonus: number;
  dispatcherPhone: string;
}

export interface PickupWaybillItem {
  id: string;
  trackingNumber: string;
  pieces: number;
  recipientName?: string;
  itemsSummary: string;
  notes?: string;
  statusId?: number | null;
  status?: string;
  received?: boolean;
  receivedVia?: 'qr' | 'manual';
}

export interface MerchantReturnShipmentItem {
  id: string;
  trackingNumber: string;
  pieces: number;
  recipientName?: string;
  itemsSummary?: string;
  notes?: string;
  statusId?: number | null;
  status?: string;
}

export interface MerchantReturnBatch {
  id: string;
  batchId: string;
  batchCode: string;
  merchantId?: string;
  merchantName: string;
  merchantPhone: string;
  address: string;
  lat: number | null;
  lng: number | null;
  distanceKm?: number | null;
  isNearest?: boolean;
  isApproxLocation?: boolean;
  currencySymbol?: string;
  shipmentsCount: number;
  totalPieces: number;
  cashToMerchant: number;
  status: string;
  statusId?: number | null;
  statusLabel?: string;
  notes?: string;
  shipments: MerchantReturnShipmentItem[];
  updatedAt?: string;
}

export interface MerchantPayoutBatch {
  id: string;
  batchId: string;
  batchCode: string;
  merchantId?: string;
  merchantName: string;
  merchantPhone?: string;
  amount: number;
  shipmentsCount: number;
  status?: string;
}

export interface ShipmentTask {
  id: string;
  trackingNumber: string;
  category: TaskCategory;
  status: string;
  statusId?: number | null;
  statusLabel?: string;
  isPickupBatch?: boolean;
  batchId?: string;
  batchCode?: string;
  shipmentsCount?: number;
  batchShipments?: PickupWaybillItem[];
  receivedVia?: 'qr' | 'manual';
  priority?: 'urgent' | 'high_value' | 'normal';
  timeWindow?: string;
  customerName: string;
  customerPhone: string;
  customerRating?: number;
  address: string;
  district: string;
  lat: number | null;
  lng: number | null;
  distanceKm?: number | null;
  isNearest?: boolean;
  isApproxLocation?: boolean;
  currencySymbol?: string;
  codAmount: number;
  shippingFee?: number;
  isPrepaid: boolean;
  merchantName: string;
  itemsSummary: string;
  itemsCount: number;
  weightKg?: number;
  notes?: string;
  otpRequired?: boolean;
  updatedAt?: string;
}

export interface BranchTarget {
  id?: string;
  name: string;
  address?: string;
  phone?: string;
  lat: number | null;
  lng: number | null;
  distanceKm?: number | null;
  reason?: string;
}

export interface TransferShipmentItem {
  id: string;
  trackingNumber: string;
  pieces?: number;
  recipientName?: string;
  statusLabel?: string;
}

export interface TransferHandoff {
  id: string;
  transferId?: string;
  shipmentId?: string;
  trackingNumber: string;
  phase: 1 | 2;
  status?: string;
  statusId?: number | null;
  statusLabel?: string;
  role?: 'sender' | 'receiver';
  sourceBranchName?: string;
  targetBranchName?: string;
  targetBranchAddress?: string;
  targetBranchPhone?: string;
  targetBranchLat: number | null;
  targetBranchLng: number | null;
  branchDistanceKm?: number | null;
  counterpartCourierId?: string;
  counterpartName?: string;
  counterpartBranchName?: string;
  counterpartPhone?: string;
  counterpartLat: number | null;
  counterpartLng: number | null;
  shipmentsCount: number;
  totalPieces?: number;
  shipments: TransferShipmentItem[];
  distanceKm?: number | null;
  distanceMeters?: number | null;
  isMeetingPoint?: boolean;
  isNearRoute?: boolean;
  isNearest?: boolean;
  isApproxLocation?: boolean;
  currencySymbol?: string;
  confirmAction?: string;
  handoffStage?: string;
  awaitingMyReceiveConfirm?: boolean;
  notes?: string;
  updatedAt?: string;
}

export interface CustodyParcel {
  id: string;
  trackingNumber: string;
  type:
    | 'partial_return'
    | 'postponed'
    | 'full_return'
    | 'pickup_in_custody'
    | 'transfer_received';
  typeLabelAr: string;
  typeLabelEn: string;
  summaryAr: string;
  summaryEn: string;
  metaAr: string;
  metaEn: string;
  pieces: number;
}

export interface CustodySummary {
  totalCodCash: number;
  merchantPayoutCustodyTotal: number;
  merchantPayoutBatches: MerchantPayoutBatch[];
  currencySymbol?: string;
  shiftLabelAr: string;
  shiftLabelEn: string;
  successfulOrders: number;
  electronicPaidAmount: number;
  shippingFeesAmount: number;
  deadlineTimeAr: string;
  deadlineTimeEn: string;
  masterBarcode: string;
  shiftNumber: string;
  lastUpdatedAr: string;
  lastUpdatedEn: string;
  pendingParcels: CustodyParcel[];
}

export interface GeoPoint {
  lat: number;
  lng: number;
  accuracy?: number;
  heading?: number | null;
  speed?: number | null;
  timestamp: number;
}

export interface ShiftSettlementRecord {
  id: string;
  date: string;
  shiftCode: string;
  codSettled: number;
  parcelsReturned: number;
  status: 'settled' | 'verified';
}

export interface TenantBranding {
  slug: string;
  name: string;
  nameAr?: string;
  nameEn?: string;
  logoUrl?: string;
  currencySymbol?: string;
  apkUrl?: string;
  supportPhone?: string;
  branchMode?: BranchMode;
  isSingleBranch?: boolean;
  liveMapEnabled?: boolean;
  branchTransferEnabled?: boolean;
  dispatchEnabled?: boolean;
}

export type DispatchOfferType = 'new' | 'addon';

export interface DispatchOfferOrderItem {
  id: string;
  trackingNumber?: string;
  customerName?: string;
  address?: string;
  itemsSummary?: string;
  codAmount: number;
  itemsCount?: number;
}

export interface DispatchOffer {
  id: string;
  offerType: DispatchOfferType;
  offerTypeLabel?: string;
  merchantName: string;
  merchantAddress: string;
  merchantLat: number | null;
  merchantLng: number | null;
  distanceToMerchantKm: number | null;
  generalArea?: string;
  ordersCount: number;
  itemsSummary: string;
  totalCod: number;
  maxGapKm: number;
  expiresAtMs: number;
  ttlSeconds: number;
  currencySymbol?: string;
  shipmentIds: string[];
  orders: DispatchOfferOrderItem[];
}

export type LocationAccuracyLevel = 'exact' | 'area' | 'governorate';

export interface ActiveRouteStop {
  id: string;
  shipmentId: string;
  trackingNumber: string;
  stopOrder: number;
  stopType: 'pickup' | 'delivery' | 'return';
  customerName: string;
  customerPhone: string;
  merchantName: string;
  merchantAddress?: string;
  merchantPhone?: string;
  merchantLat?: number | null;
  merchantLng?: number | null;
  merchantDistanceKm?: number | null;
  isPickedUpFromMerchant: boolean;
  address: string;
  district: string;
  itemsSummary: string;
  itemsCount: number;
  codAmount: number;
  shippingFee?: number;
  isPrepaid: boolean;
  locationAccuracy: LocationAccuracyLevel;
  distanceFromPrevKm: number | null;
  lat: number | null;
  lng: number | null;
  status: string;
  statusId?: number | null;
  statusLabel?: string;
  isCompleted: boolean;
  currencySymbol?: string;
  notes?: string;
  shipmentTask: ShipmentTask;
}

export interface ActiveRouteSummary {
  routeId?: string;
  status?: string;
  totalStops: number;
  completedStops: number;
  remainingStops: number;
  totalDistanceKm: number | null;
  totalCod: number;
  currencySymbol?: string;
  stops: ActiveRouteStop[];
}
