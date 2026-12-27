import {
  BookedShift,
  FinancialRoutingMode,
  RescueTransferLogItem,
  SettlementCycle,
  ShiftRunStatus,
  ShiftsStateSummary,
  ShiftTemplate,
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
  if (value === null || value === undefined || value === '') return null;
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
    .map((item, idx) => ({
      id: pickStr(item.id, item.shift_id, `shift-${idx + 1}`),
      templateId: pickStr(item.template_id, item.shift_template_id) || undefined,
      name: pickStr(item.name, item.template_name, item.title, `شفت ${idx + 1}`),
      shiftDate: pickStr(item.shift_date, item.date, new Date().toISOString().slice(0, 10)).slice(0, 10),
      startTime: pickStr(item.start_time, item.from_time, '09:00').slice(0, 5),
      endTime: pickStr(item.end_time, item.to_time, '17:00').slice(0, 5),
      status: normalizeShiftRunStatus(item.status ?? item.shift_status),
      startedAtMs: parseTimestampMs(item.started_at ?? item.start_at ?? item.clock_in_at),
      endedAtMs: parseTimestampMs(item.ended_at ?? item.end_at ?? item.clock_out_at),
      breakStartedAtMs: parseTimestampMs(item.break_started_at ?? item.pause_started_at),
      totalBreakSeconds: toNum(item.total_break_seconds ?? item.break_seconds, 0),
      ordersCompleted: toNum(item.orders_completed ?? item.delivered_count, 0),
    }));

  let currentShift: BookedShift | null = null;
  if (data.current_shift && typeof data.current_shift === 'object') {
    const cs = data.current_shift as AnyRecord;
    currentShift = {
      id: pickStr(cs.id, cs.shift_id, 'current-shift'),
      templateId: pickStr(cs.template_id, cs.shift_template_id) || undefined,
      name: pickStr(cs.name, cs.template_name, cs.title, 'الشفت الحالي'),
      shiftDate: pickStr(cs.shift_date, cs.date, new Date().toISOString().slice(0, 10)).slice(0, 10),
      startTime: pickStr(cs.start_time, cs.from_time, '09:00').slice(0, 5),
      endTime: pickStr(cs.end_time, cs.to_time, '17:00').slice(0, 5),
      status: normalizeShiftRunStatus(cs.status ?? cs.shift_status),
      startedAtMs: parseTimestampMs(cs.started_at ?? cs.clock_in_at),
      endedAtMs: parseTimestampMs(cs.ended_at ?? cs.clock_out_at),
      breakStartedAtMs: parseTimestampMs(cs.break_started_at ?? cs.pause_started_at),
      totalBreakSeconds: toNum(cs.total_break_seconds ?? cs.break_seconds, 0),
      ordersCompleted: toNum(cs.orders_completed ?? cs.delivered_count, 0),
    };
  } else {
    currentShift =
      bookedShifts.find((s) => s.status === 'active' || s.status === 'on_break') ||
      bookedShifts.find((s) => s.shiftDate === new Date().toISOString().slice(0, 10) && s.status !== 'ended') ||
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
  if (t.includes('cod') || t.includes('collection')) return 'cod_collection';
  if (t.includes('commission') || t.includes('fee') || t.includes('earning')) return 'delivery_commission';
  if (t.includes('out_of_pocket') || t.includes('pocket') || t.includes('merchant_paid') || t.includes('prepay')) {
    return 'merchant_out_of_pocket';
  }
  if (t.includes('settlement') || t.includes('payout') || t.includes('deposit') || t.includes('clear')) {
    return 'settlement';
  }
  if (t.includes('salary') || t.includes('wage')) return 'salary';
  if (t.includes('adjust') || t.includes('admin') || t.includes('bonus') || t.includes('penalty')) {
    return 'admin_adjustment';
  }
  return 'other';
}

export function normalizeWalletResponse(raw: unknown): WalletSummary {
  if (!raw || typeof raw !== 'object') {
    return {
      netBalance: 0,
      settlementCycle: 'daily',
      financialRoutingMode: 'normal',
      totalCodCollected: 0,
      totalCommissionEarned: 0,
      totalOutOfPocket: 0,
      transactions: [],
    };
  }
  const root = raw as AnyRecord;
  const data = (root.data && typeof root.data === 'object' ? root.data : root) as AnyRecord;
  const wallet = (data.wallet && typeof data.wallet === 'object' ? data.wallet : data) as AnyRecord;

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
            : [];

  const transactions: WalletTransaction[] = rawTx
    .filter((entry): entry is AnyRecord => Boolean(entry && typeof entry === 'object'))
    .map((tx, idx) => {
      const rawAmount = toNum(tx.amount ?? tx.value ?? tx.net_amount, 0);
      const rawDir = pickStr(tx.direction, tx.entry_type, tx.kind).toLowerCase();
      const direction: 'credit' | 'debit' =
        rawDir === 'debit' || rawDir === 'out' || rawDir === 'minus' || rawAmount < 0
          ? 'debit'
          : 'credit';
      const signedAmount =
        direction === 'debit' && rawAmount > 0 ? -rawAmount : direction === 'credit' && rawAmount < 0 ? Math.abs(rawAmount) : rawAmount;
      return {
        id: pickStr(tx.id, tx.tx_id, tx.entry_id, `tx-${idx + 1}`),
        type: normalizeWalletTxType(tx.type ?? tx.tx_type ?? tx.category),
        typeLabel: pickStr(tx.type_label, tx.label_ar, tx.title) || undefined,
        amount: signedAmount,
        direction,
        description: pickStr(tx.description, tx.notes, tx.title, tx.label, ''),
        trackingNumber: pickStr(tx.tracking_number, tx.waybill_number) || undefined,
        createdAt: pickStr(tx.created_at, tx.date, tx.timestamp, ''),
      };
    });

  const netBalance = toNum(
    wallet.net_balance ?? wallet.balance ?? wallet.courier_balance ?? data.net_balance ?? data.balance,
    0
  );

  return {
    netBalance,
    currencySymbol: pickStr(wallet.currency_symbol, data.currency_symbol, root.currency_symbol) || undefined,
    settlementCycle: normalizeSettlementCycle(
      wallet.settlement_cycle ?? wallet.payout_cycle ?? data.settlement_cycle ?? data.contract?.settlement_cycle
    ),
    financialRoutingMode: normalizeFinancialRoutingMode(
      wallet.financial_routing_mode ??
        wallet.routing_mode ??
        data.financial_routing_mode ??
        data.routing_mode ??
        root.financial_routing_mode
    ),
    totalCodCollected: toNum(wallet.total_cod_collected ?? wallet.cod_total ?? data.total_cod_collected, 0),
    totalCommissionEarned: toNum(
      wallet.total_commission_earned ?? wallet.commission_total ?? wallet.earnings_total ?? data.total_commission_earned,
      0
    ),
    totalOutOfPocket: toNum(
      wallet.total_out_of_pocket ?? wallet.out_of_pocket_total ?? data.total_out_of_pocket,
      0
    ),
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
