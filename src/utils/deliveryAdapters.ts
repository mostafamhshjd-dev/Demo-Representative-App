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
      transactions: [],
    };
  }
  const root = raw as AnyRecord;
  const data = (root.data && typeof root.data === 'object' ? root.data : root) as AnyRecord;
  const wallet = (data.wallet && typeof data.wallet === 'object' ? data.wallet : data) as AnyRecord;
  const summary = (data.summary && typeof data.summary === 'object'
    ? data.summary
    : wallet.summary && typeof wallet.summary === 'object'
      ? wallet.summary
      : {}) as AnyRecord;
  const contract = (data.contract && typeof data.contract === 'object'
    ? data.contract
    : wallet.contract && typeof wallet.contract === 'object'
      ? wallet.contract
      : {}) as AnyRecord;
  const credits = (data.credits ?? data.for_you ?? wallet.credits ?? summary.credits ?? {}) as AnyRecord;
  const debits = (data.debits ?? data.against_you ?? data.owed ?? wallet.debits ?? summary.debits ?? {}) as AnyRecord;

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

  // Credits breakdown («لك»)
  const totalCommissionEarned = toNum(
    credits.commissions ??
      credits.commission ??
      summary.commissions ??
      wallet.total_commission_earned ??
      wallet.commission_total ??
      wallet.earnings_total ??
      data.total_commission_earned ??
      data.commissions_total,
    0
  );
  const explicitSalaryBonus = toNullableNum(
    credits.salary_bonus ??
      credits.salary_and_bonus ??
      summary.salary_bonus ??
      wallet.total_salary_bonus ??
      wallet.salary_bonus_total ??
      data.total_salary_bonus ??
      data.salary_bonus_total
  );
  const salaryPart = toNum(
    credits.salary ?? summary.salary ?? wallet.salary_total ?? data.salary_total ?? data.salary,
    0
  );
  const bonusPart = toNum(
    credits.bonus ?? credits.bonuses ?? summary.bonuses ?? wallet.bonus_total ?? data.bonus_total ?? data.bonuses,
    0
  );
  const totalSalaryBonus = explicitSalaryBonus !== null ? explicitSalaryBonus : salaryPart + bonusPart;

  const totalOutOfPocket = toNum(
    credits.out_of_pocket ??
      credits.merchant_paid ??
      summary.out_of_pocket ??
      wallet.total_out_of_pocket ??
      wallet.out_of_pocket_total ??
      wallet.merchant_paid_total ??
      data.total_out_of_pocket ??
      data.paid_to_merchant_total,
    0
  );

  const explicitTotalCredit = toNullableNum(
    credits.total ??
      summary.total_credit ??
      summary.credits_total ??
      wallet.total_credit ??
      wallet.credits_total ??
      wallet.for_courier_total ??
      data.total_credit ??
      data.total_for_courier
  );
  const totalCredit =
    explicitTotalCredit !== null
      ? explicitTotalCredit
      : totalCommissionEarned + totalSalaryBonus + totalOutOfPocket;

  // Debits breakdown («عليك»)
  const totalCodCollected = toNum(
    debits.cod_unremitted ??
      debits.cod_pending ??
      debits.custody_cod ??
      debits.cod ??
      summary.cod_unremitted ??
      wallet.cod_unremitted ??
      wallet.pending_cod ??
      wallet.custody_cod ??
      wallet.total_cod_collected ??
      wallet.cod_total ??
      data.cod_unremitted ??
      data.total_cod_collected,
    0
  );
  const explicitAdvancesDeductions = toNullableNum(
    debits.advances_deductions ??
      debits.advances_and_deductions ??
      summary.advances_deductions ??
      wallet.total_advances_deductions ??
      wallet.advances_deductions_total ??
      data.total_advances_deductions ??
      data.advances_and_deductions
  );
  const advancesPart = toNum(
    debits.advances ?? summary.advances ?? wallet.advances_total ?? data.advances_total ?? data.advances,
    0
  );
  const deductionsPart = toNum(
    debits.deductions ?? summary.deductions ?? wallet.deductions_total ?? data.deductions_total ?? data.deductions,
    0
  );
  const totalAdvancesDeductions =
    explicitAdvancesDeductions !== null ? explicitAdvancesDeductions : advancesPart + deductionsPart;

  const totalShortage = toNum(
    debits.shortage ??
      debits.deficit ??
      summary.shortage ??
      wallet.total_shortage ??
      wallet.shortage_total ??
      data.total_shortage ??
      data.shortage_total ??
      data.deficit_total,
    0
  );

  const explicitTotalDebit = toNullableNum(
    debits.total ??
      summary.total_debit ??
      summary.debits_total ??
      wallet.total_debit ??
      wallet.debits_total ??
      wallet.owed_total ??
      data.total_debit ??
      data.total_on_courier
  );
  const totalDebit =
    explicitTotalDebit !== null
      ? explicitTotalDebit
      : totalCodCollected + totalAdvancesDeductions + totalShortage;

  const explicitNetBalance = toNullableNum(
    summary.net_balance ??
      wallet.net_balance ??
      wallet.final_net ??
      wallet.balance ??
      wallet.courier_balance ??
      data.net_balance ??
      data.final_net ??
      data.balance
  );
  const netBalance = explicitNetBalance !== null ? explicitNetBalance : totalCredit - totalDebit;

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
    totalCodCollected,
    totalCommissionEarned,
    totalSalaryBonus,
    totalOutOfPocket,
    totalAdvancesDeductions,
    totalShortage,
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
