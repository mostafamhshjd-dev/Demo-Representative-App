export type Language = 'ar' | 'en';
export type ThemeMode = 'dark' | 'light';
export type ActiveTab = 'tasks' | 'route' | 'map' | 'shifts' | 'wallet' | 'custody' | 'profile';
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

export type MerchantReturnHandoffStatus =
  | 'in_custody'
  | 'pending_merchant_confirm'
  | 'confirmed';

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
  returnHandoffStatus?: MerchantReturnHandoffStatus;
  awaitingMerchantConfirm?: boolean;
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
  customerAltPhone?: string;
  customerRating?: number;
  address: string;
  district: string;
  neighborhoodName?: string;
  lat: number | null;
  lng: number | null;
  distanceKm?: number | null;
  isNearest?: boolean;
  isApproxLocation?: boolean;
  currencySymbol?: string;
  codAmount: number;
  orderValue?: number;
  shippingFee?: number;
  isPrepaid: boolean;
  merchantName: string;
  merchantAddress?: string;
  merchantPhone?: string;
  merchantLat?: number | null;
  merchantLng?: number | null;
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
  shipmentId?: string;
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
  merchantId?: string;
  merchantName?: string;
  merchantPhone?: string;
  merchantAddress?: string;
  merchantLat?: number | null;
  merchantLng?: number | null;
  returnHandoffStatus?: MerchantReturnHandoffStatus;
  awaitingMerchantConfirm?: boolean;
  status?: string;
  statusLabel?: string;
}

export interface MerchantReturnGroupItem {
  key: string;
  shipmentId?: string;
  batchId?: string;
  trackingNumber: string;
  returnType: 'full_return' | 'partial_return';
  pieces: number;
  customerName?: string;
  summary?: string;
  status?: string;
  statusLabel?: string;
  returnHandoffStatus: MerchantReturnHandoffStatus;
}

export interface MerchantReturnGroup {
  groupKey: string;
  merchantId?: string;
  merchantName: string;
  merchantPhone?: string;
  merchantAddress?: string;
  lat: number | null;
  lng: number | null;
  batchIds: string[];
  items: MerchantReturnGroupItem[];
  totalPieces: number;
  allPendingConfirm: boolean;
  anyPendingConfirm: boolean;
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

export interface AppUpdateInfo {
  versionCode: number;
  versionName: string;
  apkUrl?: string;
  releaseNotes?: string;
  forceUpdate: boolean;
}

export interface TenantBranding {
  slug: string;
  name: string;
  nameAr?: string;
  nameEn?: string;
  logoUrl?: string;
  courierIconUrl?: string;
  currencySymbol?: string;
  apkUrl?: string;
  supportPhone?: string;
  courierUpdate?: AppUpdateInfo;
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
  financialRoutingMode?: FinancialRoutingMode;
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
  customerAltPhone?: string;
  merchantName: string;
  merchantAddress?: string;
  merchantPhone?: string;
  merchantLat?: number | null;
  merchantLng?: number | null;
  merchantDistanceKm?: number | null;
  isPickedUpFromMerchant: boolean;
  acceptedAtMs?: number | null;
  arrivedMerchantAtMs?: number | null;
  paidOutOfPocketAmount?: number;
  createdAt?: string;
  completedAt?: string;
  address: string;
  district: string;
  neighborhoodName?: string;
  itemsSummary: string;
  itemsCount: number;
  codAmount: number;
  orderValue?: number;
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
  financialRoutingMode?: FinancialRoutingMode;
  stops: ActiveRouteStop[];
}

export type FinancialRoutingMode =
  | 'normal'
  | 'prepaid_only'
  | 'salary_street_settlement'
  | 'suspended_settlement';

export type SettlementCycle = 'daily' | 'weekly' | 'monthly';

export type ShiftRunStatus = 'not_started' | 'active' | 'on_break' | 'ended';

export interface ShiftTemplate {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  zoneName?: string;
  maxCouriers?: number;
  bookedCount?: number;
  isBookedForDate?: Record<string, boolean>;
  hourlyBonus?: number;
}

export interface BookedShift {
  id: string;
  templateId?: string;
  name: string;
  shiftDate: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  zoneName?: string;
  plannedHours?: number;
  workedHours?: number;
  rawStatus?: string;
  isCancelled?: boolean;
  status: ShiftRunStatus;
  startedAtMs?: number | null;
  endedAtMs?: number | null;
  breakStartedAtMs?: number | null;
  totalBreakSeconds?: number;
  ordersCompleted?: number;
}

export interface ShiftsStateSummary {
  templates: ShiftTemplate[];
  bookedShifts: BookedShift[];
  currentShift: BookedShift | null;
  todayOrdersCount: number;
  todayDeliveredCount: number;
  unavailable?: boolean;
}

export type WalletTxType =
  | 'cod_collection'
  | 'delivery_commission'
  | 'merchant_out_of_pocket'
  | 'settlement'
  | 'salary'
  | 'bonus'
  | 'advance'
  | 'deduction'
  | 'shortage'
  | 'admin_adjustment'
  | 'other';

export interface WalletTransaction {
  id: string;
  type: WalletTxType;
  typeLabel?: string;
  amount: number; // positive = for courier (لك), negative = owed by courier (عليك)
  direction: 'credit' | 'debit';
  description: string;
  trackingNumber?: string;
  createdAt: string;
}

export interface WalletBreakdownItem {
  key: string;
  label: string;
  amount: number;
}

export interface WalletSummary {
  netBalance: number; // >0 => لك (credit), <0 => عليك (debit), ===0 => متصفي
  currencySymbol?: string;
  contractName?: string;
  settlementCycle: SettlementCycle;
  settlementCycleLabel?: string;
  financialRoutingMode: FinancialRoutingMode;
  totalCredit?: number;
  totalDebit?: number;
  totalCodCollected: number;
  totalCommissionEarned: number;
  totalSalaryBonus?: number;
  totalOutOfPocket: number;
  totalAdvancesDeductions?: number;
  totalShortage?: number;
  extraCreditItems?: WalletBreakdownItem[];
  extraDebitItems?: WalletBreakdownItem[];
  transactions: WalletTransaction[];
  unavailable?: boolean;
}

export type SosReason = 'vehicle_breakdown' | 'accident' | 'medical' | 'other';

export type OtpOperationType = 'rescue_transfer' | 'merchant_return';

export interface RescueTransferLogItem {
  id: string;
  type: OtpOperationType;
  trackingNumber: string;
  counterpartName?: string;
  status: 'pending' | 'verified' | 'completed' | 'failed';
  statusLabel?: string;
  notes?: string;
  createdAt: string;
}

