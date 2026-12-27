import {
  BookedShift,
  FinancialRoutingMode,
  RescueTransferLogItem,
  SettlementCycle,
  ShiftRunStatus,
  ShiftsStateSummary,
  ShiftTemplate,
  WalletBreakdownItem,
  WalletSummary,
  WalletTransaction,
  WalletTxType,
} from '../types/courier';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

function toNum(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toNullableNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function pickStr(...candidates: unknown[]): string {
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim() !== '') return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return '';
}

function parseTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) {
      return numeric < 1e12 ? numeric * 1000 : numeric;
    }
    const dt = Date.parse(trimmed.replace(' ', 'T'));
    return Number.isNaN(dt) ? null : dt;
  }
  return null;
}

export function normalizeFinancialRoutingMode(raw: unknown): FinancialRoutingMode {
  const token = String(raw ?? '').trim().toLowerCase();
  if (
    token === 'prepaid_only' ||
    token === 'online_only' ||
    token === 'prepaid' ||
    token.includes('online_only') ||
    token.includes('prepaid_only')
  ) {
    return 'prepaid_only';
  }
  if (
    token === 'salary_street_settlement' ||
    token === 'salary_settlement' ||
    token === 'street_salary' ||
    token.includes('salary')
  ) {
    return 'salary_street_settlement';
  }
  if (
    token === 'suspended_settlement' ||
    token === 'suspended' ||
    token === 'paused' ||
    token === 'blocked' ||
    token.includes('suspend')
  ) {
    return 'suspended_settlement';
  }
  return 'normal';
}

export function normalizeSettlementCycle(raw: unknown): SettlementCycle {
  const token = String(raw ?? '').trim().toLowerCase();
  if (token.includes('week') || token === 'أسبوعي' || token === 'اسبوعي') return 'weekly';
  if (token.includes('month') || token === 'شهري') return 'monthly';
  return 'daily';
}

export function isTodayLocalDateString(rawDate?: string | null): boolean {
  if (!rawDate) return true; // If server doesn't send a date, don't drop it silently
  const ms = parseTimestampMs(rawDate);
  if (ms === null) return true;
  const d = new Date(ms);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export function isEndpointUnavailableError(err: unknown): boolean {
  const status =
    (err as { status?: number; code?: number })?.status ??
    (err as { code?: number })?.code ??
    0;
  return status === 404 || status === 405 || status === 501;
}

export function normalizeShiftTemplates(raw: unknown): ShiftTemplate[] {
  if (!raw || typeof raw !== 'object') return [];
  const root = raw as AnyRecord;
  const data = root.data ?? root;
  const list: unknown[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.templates)
      ? data.templates
      : Array.isArray(data?.shift_templates)
        ? data.shift_templates
        : Array.isArray(data?.items)
          ? data.items
          : Array.isArray(root.templates)
            ? root.templates
            : [];

  return list
    .filter((entry): entry is AnyRecord => Boolean(entry && typeof entry === 'object'))
    .map((item, idx) => ({
      id: pickStr(item.id, item.template_id, `tpl-${idx + 1}`),
      name: pickStr(item.name, item.name_ar, item.title, `شفت ${idx + 1}`),
      startTime: pickStr(item.start_time, item.from_time, item.starts_at, '09:00').slice(0, 5),
      endTime: pickStr(item.end_time, item.to_time, item.ends_at, '17:00').slice(0, 5),
      zoneName: pickStr(item.zone_name, item.area_name, item.zone) || undefined,
      maxCouriers: toNullableNum(item.max_couriers ?? item.capacity) ?? undefined,
      bookedCount: toNullableNum(item.booked_count ?? item.assigned_count) ?? undefined,
      hourlyBonus: toNullableNum(item.hourly_bonus ?? item.bonus_amount) ?? undefined,
    }));
}

export function calculateShiftHours(startTime: string, endTime: string): number {
  const parseMinutes = (val: string): number | null => {
    const match = /^(\d{1,2}):(\d{2})/.exec(String(val || '').trim());
    if (!match) return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
      return null;
    }
    return h * 60 + m;
  };
  const startMin = parseMinutes(startTime);
  const endMin = parseMinutes(endTime);
  if (startMin === null || endMin === null || startMin === endMin) return 0;
  const diff = endMin > startMin ? endMin - startMin : 24 * 60 - startMin + endMin;
  return Math.round((diff / 60) * 100) / 100;
}

function isCancelledStatus(raw: unknown): boolean {
  const s = String(raw ?? '').trim().toLowerCase();
  return s === 'cancelled' || s === 'canceled' || s === 'ملغي' || s === 'ملغى';
}

function normalizeShiftRunStatus(raw: unknown): ShiftRunStatus {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'active' || s === 'started' || s === 'online' || s === 'running' || s === 'in_progress') {
    return 'active';
  }
  if (s === 'on_break' || s === 'break' || s === 'paused') {
    return 'on_break';
  }
  if (
    s === 'ended' ||
    s === 'finished' ||
    s === 'completed' ||
    s === 'closed' ||
    s === 'cancelled' ||
    s === 'canceled'
  ) {
    return 'ended';
  }
  return 'not_started';
}

function mapBookedShiftItem(item: AnyRecord, fallbackId: string, fallbackName: string): BookedShift {
  const startTime = pickStr(item.start_time, item.from_time, item.starts_at, '09:00').slice(0, 5);
  const endTime = pickStr(item.end_time, item.to_time, item.ends_at, '17:00').slice(0, 5);
  const rawStatus = pickStr(item.status, item.shift_status);
  const serverPlannedHours = toNullableNum(
    item.planned_hours ?? item.duration_hours ?? item.scheduled_hours ?? item.hours
  );
  const plannedHours =
    serverPlannedHours !== null && serverPlannedHours > 0
      ? Math.round(serverPlannedHours * 100) / 100
      : calculateShiftHours(startTime, endTime);
  const workedHoursVal = toNullableNum(item.worked_hours ?? item.actual_hours);
  return {
    id: pickStr(item.id, item.shift_id, fallbackId),
    templateId: pickStr(item.template_id, item.shift_template_id) || undefined,
    name: pickStr(item.name, item.template_name, item.title, fallbackName),
    shiftDate: pickStr(item.shift_date, item.date, new Date().toISOString().slice(0, 10)).slice(0, 10),
    startTime,
    endTime,
    zoneName: pickStr(item.zone_name, item.area_name, item.zone) || undefined,
    plannedHours,
    workedHours: workedHoursVal !== null ? Math.round(workedHoursVal * 100) / 100 : undefined,
    rawStatus: rawStatus || undefined,
    isCancelled: isCancelledStatus(rawStatus),
    status: normalizeShiftRunStatus(rawStatus),
    startedAtMs: parseTimestampMs(item.started_at ?? item.start_at ?? item.clock_in_at),
    endedAtMs: parseTimestampMs(item.ended_at ?? item.end_at ?? item.clock_out_at),
    breakStartedAtMs: parseTimestampMs(item.break_started_at ?? item.pause_started_at),
    totalBreakSeconds: toNum(item.total_break_seconds ?? item.break_seconds, 0),
    ordersCompleted: toNum(item.orders_completed ?? item.delivered_count, 0),
  };
}

export function normalizeShiftsResponse(rawShifts: unknown, rawTemplates?: unknown): ShiftsStateSummary {
  const root = (rawShifts && typeof rawShifts === 'object' ? rawShifts : {}) as AnyRecord;
  const data = (root.data && typeof root.data === 'object' ? root.data : root) as AnyRecord;
  const templates = normalizeShiftTemplates(rawTemplates ?? rawShifts);

  const list: unknown[] = Array.isArray(data)
    ? data
    : Array.isArray(data.shifts)
      ? data.shifts
      : Array.isArray(data.my_shifts)
        ? data.my_shifts
        : Array.isArray(data.courier_shifts)
          ? data.courier_shifts
          : Array.isArray(data.booked_shifts)
            ? data.booked_shifts
            : Array.isArray(data.items)
              ? data.items
              : Array.isArray(root.shifts)
                ? root.shifts
                : [];

  const bookedShifts: BookedShift[] = list
    .filter((entry): entry is AnyRecord => Boolean(entry && typeof entry === 'object'))
    .map((item, idx) => mapBookedShiftItem(item, `shift-${idx + 1}`, `شفت ${idx + 1}`));

  let currentShift: BookedShift | null = null;
  if (data.current_shift && typeof data.current_shift === 'object') {
    currentShift = mapBookedShiftItem(
      data.current_shift as AnyRecord,
      'current-shift',
      'الشفت الحالي'
    );
  } else {
    const todayIso = new Date().toISOString().slice(0, 10);
    currentShift =
      bookedShifts.find((s) => s.status === 'active' || s.status === 'on_break') ||
      bookedShifts.find((s) => s.shiftDate === todayIso && s.status !== 'ended' && !s.isCancelled) ||
      null;
  }

  return {
    templates: templates.length > 0 ? templates : normalizeShiftTemplates(data),
    bookedShifts,
    currentShift,
    todayOrdersCount: toNum(data.today_orders_count ?? data.orders_today ?? root.today_orders_count, 0),
    todayDeliveredCount: toNum(data.today_delivered_count ?? data.delivered_today ?? root.today_delivered_count, 0),
  };
}

function normalizeWalletTxType(raw: unknown): WalletTxType {
  const t = String(raw ?? '').trim().toLowerCase();
  if (t.includes('cod') || t.includes('collection') || t.includes('custody')) return 'cod_collection';
  if (t.includes('commission') || t.includes('fee') || t.includes('earning')) return 'delivery_commission';
  if (t.includes('out_of_pocket') || t.includes('pocket') || t.includes('merchant_paid') || t.includes('prepay')) {
    return 'merchant_out_of_pocket';
  }
  if (t.includes('settlement') || t.includes('payout') || t.includes('deposit') || t.includes('clear')) {
    return 'settlement';
  }
  if (t.includes('advance') || t.includes('loan') || t.includes('سلف')) return 'advance';
  if (t.includes('shortage') || t.includes('deficit') || t.includes('عجز')) return 'shortage';
  if (t.includes('deduct') || t.includes('penalty') || t.includes('fine') || t.includes('خصم')) return 'deduction';
  if (t.includes('bonus') || t.includes('reward') || t.includes('incentive') || t.includes('مكاف')) return 'bonus';
  if (t.includes('salary') || t.includes('wage') || t.includes('راتب')) return 'salary';
  if (t.includes('adjust') || t.includes('admin')) {
    return 'admin_adjustment';
  }
  return 'other';
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function asObj(val: unknown): AnyRecord {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as AnyRecord) : {};
}

function firstNullableNum(...candidates: unknown[]): number | null {
  for (const val of candidates) {
    const n = toNullableNum(val);
    if (n !== null) return n;
  }
  return null;
}

function pickFromObjects(objs: AnyRecord[], keys: string[]): number | null {
  for (const obj of objs) {
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        const n = toNullableNum(obj[key]);
        if (n !== null) return n;
      }
    }
  }
  return null;
}

const KNOWN_CREDIT_KEYS = new Set([
  'total',
  'total_credit',
  'credits_total',
  'credit_total',
  'for_courier_total',
  'total_for_courier',
  'net',
  'net_balance',
  'balance',
  'amount',
  'commissions',
  'commission',
  'delivery_commission',
  'delivery_commissions',
  'commission_earned',
  'total_commission',
  'total_commissions',
  'total_commission_earned',
  'commission_total',
  'commissions_total',
  'courier_commission',
  'order_commissions',
  'earnings',
  'total_earnings',
  'earnings_total',
  'salary_bonus',
  'salary_and_bonus',
  'salary_and_bonuses',
  'total_salary_bonus',
  'salary_bonus_total',
  'salary',
  'fixed_salary',
  'base_salary',
  'monthly_salary',
  'daily_salary',
  'salary_total',
  'total_salary',
  'salary_amount',
  'bonus',
  'bonuses',
  'bonus_total',
  'bonuses_total',
  'total_bonus',
  'total_bonuses',
  'bonus_amount',
  'rewards',
  'reward',
  'incentives',
  'incentive',
  'shift_bonus',
  'out_of_pocket',
  'merchant_out_of_pocket',
  'merchant_paid',
  'paid_to_merchant',
  'paid_out_of_pocket',
  'out_of_pocket_paid',
  'merchant_cash_paid',
  'cash_paid_to_merchant',
  'total_out_of_pocket',
  'out_of_pocket_total',
  'merchant_paid_total',
  'paid_to_merchant_total',
  'total_merchant_paid',
  'reimbursements',
  'reimbursement',
]);

const KNOWN_DEBIT_KEYS = new Set([
  'total',
  'total_debit',
  'debits_total',
  'debit_total',
  'owed_total',
  'total_on_courier',
  'net',
  'net_balance',
  'balance',
  'amount',
  'cod_unremitted',
  'unremitted_cod',
  'cod_pending',
  'pending_cod',
  'pending_cod_total',
  'custody_cod',
  'cod_custody',
  'cod_collected',
  'collected_cod',
  'total_cod_collected',
  'total_cod',
  'cod_total',
  'cod',
  'cod_due',
  'due_cod',
  'cod_balance',
  'cod_liability',
  'unsettled_cod',
  'cash_on_hand',
  'cash_in_hand',
  'cash_custody',
  'custody',
  'custody_amount',
  'custody_total',
  'wallet_cod',
  'advances_deductions',
  'advances_and_deductions',
  'deductions_and_advances',
  'total_advances_deductions',
  'advances_deductions_total',
  'advances',
  'advance',
  'advances_total',
  'total_advances',
  'advances_amount',
  'cash_advances',
  'salary_advances',
  'loans',
  'loan',
  'total_loans',
  'deductions',
  'deduction',
  'deductions_total',
  'total_deductions',
  'deductions_amount',
  'penalties',
  'penalty',
  'total_penalties',
  'fines',
  'fine',
  'total_fines',
  'discounts',
  'shortage',
  'shortages',
  'shortage_amount',
  'shortage_total',
  'total_shortage',
  'cash_shortage',
  'settlement_shortage',
  'deficit',
  'deficits',
  'deficit_amount',
  'deficit_total',
  'total_deficit',
  'cash_deficit',
]);

const BREAKDOWN_LABELS_AR: Record<string, string> = {
  adjustments: 'تسويات / تعديلات إدارية',
  adjustment: 'تسوية / تعديل إداري',
  admin_adjustment: 'تعديل إداري',
  admin_adjustments: 'تعديلات إدارية',
  opening_balance: 'رصيد افتتاحي',
  carry_over: 'رصيد مرحّل',
  previous_balance: 'رصيد سابق',
  settlement: 'تصفية مالية',
  settlements: 'تصفيات مالية',
  refund: 'مبلغ مسترد',
  refunds: 'مبالغ مستردة',
  tips: 'إكراميات / تيبس',
  tip: 'إكرامية',
  fuel: 'بدل بنزين',
  fuel_allowance: 'بدل بنزين',
  allowance: 'بدل',
  allowances: 'بدلات',
  other: 'بنود أخرى',
  others: 'بنود أخرى',
  other_credit: 'بنود مستحقة أخرى',
  other_credits: 'بنود مستحقة أخرى',
  other_debit: 'التزامات أخرى',
  other_debits: 'التزامات أخرى',
  misc: 'بنود متنوعة',
  cash_custody: 'عُهدة نقدية',
  cod_orders: 'تحصيل أوردرات COD',
  pending_settlement: 'مستحقات معلّقة للتصفية',
  returns: 'مرتجعات',
  damaged: 'تالف / مفقود',
  penalty_amount: 'غرامة / جزاء',
  shipping_fees: 'رسوم توصيل',
  delivery_fees: 'رسوم توصيل',
  wallet_credit: 'رصيد دائن بالمحفظة',
  wallet_debit: 'رصيد مدين بالمحفظة',
};

function labelForBreakdownKey(key: string): string {
  const k = key.trim().toLowerCase();
  return BREAKDOWN_LABELS_AR[k] || key.replace(/_/g, ' ');
}

function defaultLabelForTxType(type: WalletTxType): string {
  switch (type) {
    case 'cod_collection':
      return 'تحصيل COD / عُهدة';
    case 'delivery_commission':
      return 'عمولات التوصيل';
    case 'merchant_out_of_pocket':
      return 'مدفوع للتاجر';
    case 'settlement':
      return 'تصفية مالية';
    case 'salary':
      return 'راتب';
    case 'bonus':
      return 'مكافآت';
    case 'advance':
      return 'سُلف';
    case 'deduction':
      return 'خصومات';
    case 'shortage':
      return 'عجز';
    case 'admin_adjustment':
      return 'تعديلات إدارية';
    default:
      return 'بنود أخرى';
  }
}

function isDebitTxType(type: WalletTxType): boolean {
  return (
    type === 'cod_collection' ||
    type === 'advance' ||
    type === 'deduction' ||
    type === 'shortage'
  );
}

function extractArrayBreakdown(rawArr: unknown): Array<{ key: string; label: string; amount: number; direction?: 'credit' | 'debit' }> {
  if (!Array.isArray(rawArr)) return [];
  const items: Array<{ key: string; label: string; amount: number; direction?: 'credit' | 'debit' }> = [];
  rawArr.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const rec = entry as AnyRecord;
    const key = pickStr(rec.key, rec.code, rec.type, rec.name, `item_${idx + 1}`).toLowerCase();
    const label = pickStr(rec.label_ar, rec.label, rec.title, rec.name_ar, rec.description) || labelForBreakdownKey(key);
    const amount = toNullableNum(rec.amount ?? rec.value ?? rec.total ?? rec.balance);
    if (amount === null || Math.abs(amount) < 0.005) return;
    const dirRaw = pickStr(rec.direction, rec.side, rec.kind).toLowerCase();
    const direction =
      dirRaw === 'debit' || dirRaw === 'owed' || dirRaw === 'out' || dirRaw === 'against'
        ? 'debit'
        : dirRaw === 'credit' || dirRaw === 'for' || dirRaw === 'in'
          ? 'credit'
          : undefined;
    items.push({ key, label, amount: Math.abs(roundMoney(amount)), direction });
  });
  return items;
}

export function normalizeWalletResponse(raw: unknown): WalletSummary {
  if (!raw || typeof raw !== 'object') {
    return {
      netBalance: 0,
      settlementCycle: 'daily',
      financialRoutingMode: 'normal',
      totalCredit: 0,
      totalDebit: 0,
      totalCodCollected: 0,
      totalCommissionEarned: 0,
      totalSalaryBonus: 0,
      totalOutOfPocket: 0,
      totalAdvancesDeductions: 0,
      totalShortage: 0,
      extraCreditItems: [],
      extraDebitItems: [],
      transactions: [],
    };
  }

  const root = asObj(raw);
  const data = Object.keys(asObj(root.data)).length > 0 ? asObj(root.data) : root;
  const wallet = Object.keys(asObj(data.wallet)).length > 0 ? asObj(data.wallet) : data;
  const summary =
    Object.keys(asObj(data.summary)).length > 0
      ? asObj(data.summary)
      : Object.keys(asObj(wallet.summary)).length > 0
        ? asObj(wallet.summary)
        : Object.keys(asObj(root.summary)).length > 0
          ? asObj(root.summary)
          : {};
  const totals =
    Object.keys(asObj(data.totals)).length > 0
      ? asObj(data.totals)
      : Object.keys(asObj(wallet.totals)).length > 0
        ? asObj(wallet.totals)
        : Object.keys(asObj(summary.totals)).length > 0
          ? asObj(summary.totals)
          : {};
  const breakdown =
    Object.keys(asObj(data.breakdown)).length > 0
      ? asObj(data.breakdown)
      : Object.keys(asObj(wallet.breakdown)).length > 0
        ? asObj(wallet.breakdown)
        : Object.keys(asObj(summary.breakdown)).length > 0
          ? asObj(summary.breakdown)
          : {};
  const buckets =
    Object.keys(asObj(data.buckets)).length > 0
      ? asObj(data.buckets)
      : Object.keys(asObj(wallet.buckets)).length > 0
        ? asObj(wallet.buckets)
        : Object.keys(asObj(summary.buckets)).length > 0
          ? asObj(summary.buckets)
          : {};
  const statement =
    Object.keys(asObj(data.statement)).length > 0
      ? asObj(data.statement)
      : Object.keys(asObj(wallet.statement)).length > 0
        ? asObj(wallet.statement)
        : {};
  const contract =
    Object.keys(asObj(data.contract)).length > 0
      ? asObj(data.contract)
      : Object.keys(asObj(wallet.contract)).length > 0
        ? asObj(wallet.contract)
        : {};

  // Credit / Debit container objects (guard against primitive numbers like credits: 100)
  const creditContainers = [
    asObj(data.credits),
    asObj(data.credit),
    asObj(data.credit_breakdown),
    asObj(data.for_you),
    asObj(data.for_courier),
    asObj(data.receivables),
    asObj(wallet.credits),
    asObj(wallet.credit),
    asObj(wallet.credit_breakdown),
    asObj(summary.credits),
    asObj(summary.credit),
    asObj(summary.credit_breakdown),
    asObj(breakdown.credits),
    asObj(breakdown.credit),
    asObj(buckets.credits),
    asObj(buckets.credit),
    asObj(totals.credits),
    asObj(totals.credit),
    asObj(statement.credits),
    asObj(statement.credit),
  ].filter((o) => Object.keys(o).length > 0);

  const debitContainers = [
    asObj(data.debits),
    asObj(data.debit),
    asObj(data.debit_breakdown),
    asObj(data.against_you),
    asObj(data.on_you),
    asObj(data.on_courier),
    asObj(data.owed),
    asObj(data.payables),
    asObj(data.liabilities),
    asObj(wallet.debits),
    asObj(wallet.debit),
    asObj(wallet.debit_breakdown),
    asObj(summary.debits),
    asObj(summary.debit),
    asObj(summary.debit_breakdown),
    asObj(breakdown.debits),
    asObj(breakdown.debit),
    asObj(buckets.debits),
    asObj(buckets.debit),
    asObj(totals.debits),
    asObj(totals.debit),
    asObj(statement.debits),
    asObj(statement.debit),
  ].filter((o) => Object.keys(o).length > 0);

  const generalContainers = [summary, totals, breakdown, buckets, statement, wallet, data, root].filter(
    (o) => Object.keys(o).length > 0
  );

  const creditSearchObjs = [...creditContainers, ...generalContainers];
  const debitSearchObjs = [...debitContainers, ...generalContainers];

  // Parse transactions first so we can aggregate real ledger rows if summary buckets are missing
  const rawTx: unknown[] = Array.isArray(wallet.transactions)
    ? wallet.transactions
    : Array.isArray(data.transactions)
      ? data.transactions
      : Array.isArray(wallet.ledger)
        ? wallet.ledger
        : Array.isArray(data.ledger)
          ? data.ledger
          : Array.isArray(data.entries)
            ? data.entries
            : Array.isArray(statement.transactions)
              ? statement.transactions
              : Array.isArray(statement.entries)
                ? statement.entries
                : [];

  const transactions: WalletTransaction[] = rawTx
    .filter((entry): entry is AnyRecord => Boolean(entry && typeof entry === 'object'))
    .map((tx, idx) => {
      const txType = normalizeWalletTxType(tx.type ?? tx.tx_type ?? tx.entry_type ?? tx.category ?? tx.bucket);
      const colCredit = toNullableNum(tx.credit ?? tx.credit_amount);
      const colDebit = toNullableNum(tx.debit ?? tx.debit_amount);
      const rawAmount =
        colCredit !== null && colCredit > 0
          ? colCredit
          : colDebit !== null && colDebit > 0
            ? -colDebit
            : toNum(tx.amount ?? tx.value ?? tx.net_amount, 0);
      const rawDir = pickStr(tx.direction, tx.side, tx.entry_type, tx.kind).toLowerCase();
      let direction: 'credit' | 'debit';
      if (colDebit !== null && colDebit > 0 && !(colCredit !== null && colCredit > 0)) {
        direction = 'debit';
      } else if (colCredit !== null && colCredit > 0 && !(colDebit !== null && colDebit > 0)) {
        direction = 'credit';
      } else if (
        rawDir === 'debit' ||
        rawDir === 'out' ||
        rawDir === 'minus' ||
        rawDir === 'owed' ||
        rawDir === 'against' ||
        rawAmount < 0
      ) {
        direction = 'debit';
      } else if (rawDir === 'credit' || rawDir === 'in' || rawDir === 'plus' || rawDir === 'for') {
        direction = 'credit';
      } else {
        direction = isDebitTxType(txType) ? 'debit' : 'credit';
      }
      const absAmt = Math.abs(rawAmount);
      const signedAmount = direction === 'debit' ? -absAmt : absAmt;
      return {
        id: pickStr(tx.id, tx.tx_id, tx.entry_id, `tx-${idx + 1}`),
        type: txType,
        typeLabel: pickStr(tx.type_label, tx.label_ar, tx.title, tx.bucket_label) || undefined,
        amount: signedAmount,
        direction,
        description: pickStr(tx.description, tx.notes, tx.title, tx.label, ''),
        trackingNumber: pickStr(tx.tracking_number, tx.waybill_number) || undefined,
        createdAt: pickStr(tx.created_at, tx.date, tx.timestamp, ''),
      };
    });

  // Also check array-based breakdowns from server
  const arrayCreditItems = [
    ...extractArrayBreakdown(data.credits),
    ...extractArrayBreakdown(data.credit_breakdown),
    ...extractArrayBreakdown(data.credit_items),
    ...extractArrayBreakdown(summary.credit_items),
    ...extractArrayBreakdown(summary.credits),
    ...extractArrayBreakdown(wallet.credit_items),
  ];
  const arrayDebitItems = [
    ...extractArrayBreakdown(data.debits),
    ...extractArrayBreakdown(data.debit_breakdown),
    ...extractArrayBreakdown(data.debit_items),
    ...extractArrayBreakdown(summary.debit_items),
    ...extractArrayBreakdown(summary.debits),
    ...extractArrayBreakdown(wallet.debit_items),
  ];
  const mixedBreakdownItems = extractArrayBreakdown(data.breakdown ?? wallet.breakdown ?? summary.breakdown);
  mixedBreakdownItems.forEach((item) => {
    if (item.direction === 'debit') arrayDebitItems.push(item);
    else if (item.direction === 'credit') arrayCreditItems.push(item);
  });

  // Credits breakdown («لك»)
  let totalCommissionEarned = Math.abs(
    pickFromObjects(creditSearchObjs, [
      'commissions',
      'commission',
      'delivery_commission',
      'delivery_commissions',
      'commission_earned',
      'total_commission_earned',
      'total_commissions',
      'total_commission',
      'commission_total',
      'commissions_total',
      'courier_commission',
      'order_commissions',
      'earnings_total',
      'total_earnings',
      'earnings',
      'shipping_fees',
      'delivery_fees',
    ]) ?? 0
  );

  const explicitSalaryBonus = pickFromObjects(creditSearchObjs, [
    'salary_bonus',
    'salary_and_bonus',
    'salary_and_bonuses',
    'total_salary_bonus',
    'salary_bonus_total',
  ]);
  const salaryPart =
    pickFromObjects(creditSearchObjs, [
      'salary',
      'fixed_salary',
      'base_salary',
      'monthly_salary',
      'daily_salary',
      'salary_total',
      'total_salary',
      'salary_amount',
    ]) ?? 0;
  const bonusPart =
    pickFromObjects(creditSearchObjs, [
      'bonus',
      'bonuses',
      'bonus_total',
      'bonuses_total',
      'total_bonus',
      'total_bonuses',
      'bonus_amount',
      'shift_bonus',
      'rewards',
      'reward',
      'incentives',
      'incentive',
    ]) ?? 0;
  let totalSalaryBonus = Math.abs(
    explicitSalaryBonus !== null ? explicitSalaryBonus : salaryPart + bonusPart
  );

  let totalOutOfPocket = Math.abs(
    pickFromObjects(creditSearchObjs, [
      'out_of_pocket',
      'merchant_out_of_pocket',
      'merchant_paid',
      'paid_to_merchant',
      'paid_out_of_pocket',
      'out_of_pocket_paid',
      'merchant_cash_paid',
      'cash_paid_to_merchant',
      'total_out_of_pocket',
      'out_of_pocket_total',
      'merchant_paid_total',
      'paid_to_merchant_total',
      'total_merchant_paid',
      'reimbursements',
      'reimbursement',
    ]) ?? 0
  );

  // Merge any array-based credit items
  const extraCreditItems: WalletBreakdownItem[] = [];
  const seenCreditExtraKeys = new Set<string>();
  const pushExtraCredit = (key: string, label: string, amount: number) => {
    const cleanAmt = roundMoney(Math.abs(amount));
    if (cleanAmt < 0.005) return;
    const normKey = key.trim().toLowerCase();
    if (seenCreditExtraKeys.has(normKey)) return;
    seenCreditExtraKeys.add(normKey);
    extraCreditItems.push({ key: normKey, label: label || labelForBreakdownKey(normKey), amount: cleanAmt });
  };

  for (const item of arrayCreditItems) {
    if (item.key.includes('commission') || item.key.includes('earning')) {
      totalCommissionEarned = roundMoney(totalCommissionEarned + item.amount);
    } else if (item.key.includes('salary') || item.key.includes('bonus') || item.key.includes('reward') || item.key.includes('incentive')) {
      totalSalaryBonus = roundMoney(totalSalaryBonus + item.amount);
    } else if (item.key.includes('pocket') || item.key.includes('merchant_paid') || item.key.includes('paid_to_merchant')) {
      totalOutOfPocket = roundMoney(totalOutOfPocket + item.amount);
    } else {
      pushExtraCredit(item.key, item.label, item.amount);
    }
  }

  // Discover any unmapped non-zero numeric keys inside dedicated creditContainers
  for (const container of creditContainers) {
    for (const [k, v] of Object.entries(container)) {
      const lower = k.toLowerCase();
      if (KNOWN_CREDIT_KEYS.has(lower) || lower.includes('total') || lower.includes('count') || lower.includes('id')) {
        continue;
      }
      const n = toNullableNum(v);
      if (n !== null && Math.abs(n) >= 0.005) {
        pushExtraCredit(lower, labelForBreakdownKey(lower), n);
      }
    }
  }

  // Debits breakdown («عليك»)
  let totalCodCollected = Math.abs(
    pickFromObjects(debitSearchObjs, [
      'cod_unremitted',
      'unremitted_cod',
      'cod_pending',
      'pending_cod',
      'pending_cod_total',
      'custody_cod',
      'cod_custody',
      'cash_custody',
      'custody',
      'custody_amount',
      'custody_total',
      'cash_on_hand',
      'cash_in_hand',
      'cod_collected',
      'collected_cod',
      'total_cod_collected',
      'total_cod',
      'cod_total',
      'cod_due',
      'due_cod',
      'cod_balance',
      'cod_liability',
      'unsettled_cod',
      'wallet_cod',
      'cod',
    ]) ?? 0
  );

  const explicitAdvancesDeductions = pickFromObjects(debitSearchObjs, [
    'advances_deductions',
    'advances_and_deductions',
    'deductions_and_advances',
    'total_advances_deductions',
    'advances_deductions_total',
  ]);
  const advancesPart =
    pickFromObjects(debitSearchObjs, [
      'advances',
      'advance',
      'advances_total',
      'total_advances',
      'advances_amount',
      'cash_advances',
      'salary_advances',
      'loans',
      'loan',
      'total_loans',
    ]) ?? 0;
  const deductionsPart =
    pickFromObjects(debitSearchObjs, [
      'deductions',
      'deduction',
      'deductions_total',
      'total_deductions',
      'deductions_amount',
      'penalties',
      'penalty',
      'total_penalties',
      'fines',
      'fine',
      'total_fines',
      'discounts',
    ]) ?? 0;
  let totalAdvancesDeductions = Math.abs(
    explicitAdvancesDeductions !== null ? explicitAdvancesDeductions : advancesPart + deductionsPart
  );

  let totalShortage = Math.abs(
    pickFromObjects(debitSearchObjs, [
      'shortage',
      'shortages',
      'shortage_amount',
      'shortage_total',
      'total_shortage',
      'cash_shortage',
      'settlement_shortage',
      'deficit',
      'deficits',
      'deficit_amount',
      'deficit_total',
      'total_deficit',
      'cash_deficit',
    ]) ?? 0
  );

  // Merge any array-based debit items
  const extraDebitItems: WalletBreakdownItem[] = [];
  const seenDebitExtraKeys = new Set<string>();
  const pushExtraDebit = (key: string, label: string, amount: number) => {
    const cleanAmt = roundMoney(Math.abs(amount));
    if (cleanAmt < 0.005) return;
    const normKey = key.trim().toLowerCase();
    if (seenDebitExtraKeys.has(normKey)) return;
    seenDebitExtraKeys.add(normKey);
    extraDebitItems.push({ key: normKey, label: label || labelForBreakdownKey(normKey), amount: cleanAmt });
  };

  for (const item of arrayDebitItems) {
    if (item.key.includes('cod') || item.key.includes('custody') || item.key.includes('cash_on_hand')) {
      totalCodCollected = roundMoney(totalCodCollected + item.amount);
    } else if (item.key.includes('advance') || item.key.includes('deduct') || item.key.includes('loan') || item.key.includes('penalty') || item.key.includes('fine')) {
      totalAdvancesDeductions = roundMoney(totalAdvancesDeductions + item.amount);
    } else if (item.key.includes('shortage') || item.key.includes('deficit')) {
      totalShortage = roundMoney(totalShortage + item.amount);
    } else {
      pushExtraDebit(item.key, item.label, item.amount);
    }
  }

  // Discover any unmapped non-zero numeric keys inside dedicated debitContainers
  for (const container of debitContainers) {
    for (const [k, v] of Object.entries(container)) {
      const lower = k.toLowerCase();
      if (KNOWN_DEBIT_KEYS.has(lower) || lower.includes('total') || lower.includes('count') || lower.includes('id')) {
        continue;
      }
      const n = toNullableNum(v);
      if (n !== null && Math.abs(n) >= 0.005) {
        pushExtraDebit(lower, labelForBreakdownKey(lower), n);
      }
    }
  }

  // Explicit totals (always stored as non-negative magnitudes)
  const rawTotalCredit = firstNullableNum(
    ...creditContainers.map((c) => c.total ?? c.amount ?? c.sum),
    summary.total_credit,
    summary.credits_total,
    summary.credit_total,
    totals.total_credit,
    totals.credits_total,
    totals.credit,
    totals.credits,
    wallet.total_credit,
    wallet.credits_total,
    wallet.credit_total,
    wallet.for_courier_total,
    data.total_credit,
    data.credits_total,
    data.total_for_courier,
    typeof data.credits === 'number' || typeof data.credits === 'string' ? data.credits : null,
    typeof data.credit === 'number' || typeof data.credit === 'string' ? data.credit : null,
    root.total_credit
  );
  const rawTotalDebit = firstNullableNum(
    ...debitContainers.map((c) => c.total ?? c.amount ?? c.sum),
    summary.total_debit,
    summary.debits_total,
    summary.debit_total,
    totals.total_debit,
    totals.debits_total,
    totals.debit,
    totals.debits,
    wallet.total_debit,
    wallet.debits_total,
    wallet.debit_total,
    wallet.owed_total,
    data.total_debit,
    data.debits_total,
    data.total_on_courier,
    typeof data.debits === 'number' || typeof data.debits === 'string' ? data.debits : null,
    typeof data.debit === 'number' || typeof data.debit === 'string' ? data.debit : null,
    root.total_debit
  );

  // If totals exist and summary buckets are missing/zero, aggregate directly from real ledger transactions!
  const knownCreditSumBeforeTx = roundMoney(
    totalCommissionEarned +
      totalSalaryBonus +
      totalOutOfPocket +
      extraCreditItems.reduce((s, x) => s + x.amount, 0)
  );
  const knownDebitSumBeforeTx = roundMoney(
    totalCodCollected +
      totalAdvancesDeductions +
      totalShortage +
      extraDebitItems.reduce((s, x) => s + x.amount, 0)
  );

  const txCreditsByType = new Map<WalletTxType, { amount: number; label?: string }>();
  const txDebitsByType = new Map<WalletTxType, { amount: number; label?: string }>();
  transactions.forEach((tx) => {
    const absAmt = Math.abs(tx.amount);
    if (absAmt < 0.005) return;
    if (tx.direction === 'credit') {
      const prev = txCreditsByType.get(tx.type) || { amount: 0, label: tx.typeLabel };
      txCreditsByType.set(tx.type, {
        amount: roundMoney(prev.amount + absAmt),
        label: prev.label || tx.typeLabel,
      });
    } else {
      const prev = txDebitsByType.get(tx.type) || { amount: 0, label: tx.typeLabel };
      txDebitsByType.set(tx.type, {
        amount: roundMoney(prev.amount + absAmt),
        label: prev.label || tx.typeLabel,
      });
    }
  });

  if ((rawTotalCredit === null || Math.abs(rawTotalCredit) > knownCreditSumBeforeTx + 0.005) && knownCreditSumBeforeTx < 0.005 && txCreditsByType.size > 0) {
    txCreditsByType.forEach((entry, type) => {
      if (type === 'delivery_commission') totalCommissionEarned = roundMoney(totalCommissionEarned + entry.amount);
      else if (type === 'salary' || type === 'bonus') totalSalaryBonus = roundMoney(totalSalaryBonus + entry.amount);
      else if (type === 'merchant_out_of_pocket') totalOutOfPocket = roundMoney(totalOutOfPocket + entry.amount);
      else pushExtraCredit(`tx_${type}`, entry.label || defaultLabelForTxType(type), entry.amount);
    });
  }

  if ((rawTotalDebit === null || Math.abs(rawTotalDebit) > knownDebitSumBeforeTx + 0.005) && knownDebitSumBeforeTx < 0.005 && txDebitsByType.size > 0) {
    txDebitsByType.forEach((entry, type) => {
      if (type === 'cod_collection') totalCodCollected = roundMoney(totalCodCollected + entry.amount);
      else if (type === 'advance' || type === 'deduction') totalAdvancesDeductions = roundMoney(totalAdvancesDeductions + entry.amount);
      else if (type === 'shortage') totalShortage = roundMoney(totalShortage + entry.amount);
      else pushExtraDebit(`tx_${type}`, entry.label || defaultLabelForTxType(type), entry.amount);
    });
  }

  // Final totals
  const creditSumAfterTx = roundMoney(
    totalCommissionEarned +
      totalSalaryBonus +
      totalOutOfPocket +
      extraCreditItems.reduce((s, x) => s + x.amount, 0)
  );
  const debitSumAfterTx = roundMoney(
    totalCodCollected +
      totalAdvancesDeductions +
      totalShortage +
      extraDebitItems.reduce((s, x) => s + x.amount, 0)
  );

  const totalCredit = rawTotalCredit !== null ? roundMoney(Math.abs(rawTotalCredit)) : creditSumAfterTx;
  const totalDebit = rawTotalDebit !== null ? roundMoney(Math.abs(rawTotalDebit)) : debitSumAfterTx;

  // Strict Reconciliation: NEVER hide or zero out any real residual difference between header total and lines!
  const creditResidual = roundMoney(totalCredit - creditSumAfterTx);
  if (creditResidual > 0.005) {
    pushExtraCredit('other_credit', 'بنود مستحقة أخرى', creditResidual);
  }
  const debitResidual = roundMoney(totalDebit - debitSumAfterTx);
  if (debitResidual > 0.005) {
    pushExtraDebit('other_debit', 'التزامات وعُهد أخرى', debitResidual);
  }

  const explicitNetBalance = firstNullableNum(
    summary.net_balance,
    totals.net_balance,
    wallet.net_balance,
    wallet.final_net,
    wallet.balance,
    wallet.courier_balance,
    data.net_balance,
    data.final_net,
    data.balance,
    root.net_balance
  );
  const netBalance =
    explicitNetBalance !== null ? roundMoney(explicitNetBalance) : roundMoney(totalCredit - totalDebit);

  const contractName =
    pickStr(
      contract.name,
      contract.title,
      contract.label,
      wallet.contract_name,
      data.contract_name,
      summary.contract_name,
      root.contract_name
    ) || undefined;

  const settlementCycleLabel =
    pickStr(
      contract.settlement_cycle_label,
      wallet.settlement_cycle_label,
      data.settlement_cycle_label,
      summary.settlement_cycle_label
    ) || undefined;

  return {
    netBalance,
    currencySymbol: pickStr(wallet.currency_symbol, data.currency_symbol, root.currency_symbol) || undefined,
    contractName,
    settlementCycle: normalizeSettlementCycle(
      wallet.settlement_cycle ?? wallet.payout_cycle ?? data.settlement_cycle ?? contract.settlement_cycle
    ),
    settlementCycleLabel,
    financialRoutingMode: normalizeFinancialRoutingMode(
      wallet.financial_routing_mode ??
        wallet.routing_mode ??
        data.financial_routing_mode ??
        data.routing_mode ??
        root.financial_routing_mode
    ),
    totalCredit,
    totalDebit,
    totalCodCollected: roundMoney(totalCodCollected),
    totalCommissionEarned: roundMoney(totalCommissionEarned),
    totalSalaryBonus: roundMoney(totalSalaryBonus),
    totalOutOfPocket: roundMoney(totalOutOfPocket),
    totalAdvancesDeductions: roundMoney(totalAdvancesDeductions),
    totalShortage: roundMoney(totalShortage),
    extraCreditItems,
    extraDebitItems,
    transactions,
  };
}

export function normalizeRescueTransfers(raw: unknown): RescueTransferLogItem[] {
  if (!raw || typeof raw !== 'object') return [];
  const root = raw as AnyRecord;
  const data = root.data ?? root;
  const list: unknown[] = Array.isArray(data)
    ? data
    : Array.isArray(data?.transfers)
      ? data.transfers
      : Array.isArray(data?.items)
        ? data.items
        : Array.isArray(data?.logs)
          ? data.logs
          : Array.isArray(root.transfers)
            ? root.transfers
            : [];

  return list
    .filter((entry): entry is AnyRecord => Boolean(entry && typeof entry === 'object'))
    .map((item, idx) => {
      const rawType = pickStr(item.type, item.operation_type, item.kind).toLowerCase();
      const rawStatus = pickStr(item.status, 'pending').toLowerCase();
      const status: RescueTransferLogItem['status'] =
        rawStatus === 'completed' || rawStatus === 'done'
          ? 'completed'
          : rawStatus === 'verified' || rawStatus === 'confirmed'
            ? 'verified'
            : rawStatus === 'failed' || rawStatus === 'rejected'
              ? 'failed'
              : 'pending';
      return {
        id: pickStr(item.id, item.transfer_id, `rescue-${idx + 1}`),
        type: rawType.includes('return') || rawType.includes('merchant') ? 'merchant_return' : 'rescue_transfer',
        trackingNumber: pickStr(item.tracking_number, item.waybill_number, item.code, '-'),
        counterpartName: pickStr(item.counterpart_name, item.target_courier_name, item.merchant_name) || undefined,
        status,
        statusLabel: pickStr(item.status_label, item.status_ar) || undefined,
        notes: pickStr(item.notes, item.reason) || undefined,
        createdAt: pickStr(item.created_at, item.updated_at, ''),
      };
    });
}
