import React from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  CalendarClock,
  FileText,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import {
  FinancialRoutingMode,
  Language,
  SettlementCycle,
  WalletSummary,
  WalletTxType,
} from '../types/courier';
import { formatMoney } from '../utils/formatMoney';

interface WalletScreenProps {
  wallet: WalletSummary;
  currencySymbol: string;
  lang: Language;
  loading: boolean;
  onRefresh: () => void;
}

function getCycleLabel(cycle: SettlementCycle, lang: Language, override?: string): string {
  if (override) return override;
  if (cycle === 'weekly') return lang === 'ar' ? 'أسبوعي' : 'Weekly';
  if (cycle === 'monthly') return lang === 'ar' ? 'شهري' : 'Monthly';
  return lang === 'ar' ? 'يومي' : 'Daily';
}

function getRoutingBadgeMeta(mode: FinancialRoutingMode, lang: Language) {
  switch (mode) {
    case 'prepaid_only':
      return {
        label:
          lang === 'ar'
            ? 'أونلاين فقط (لتصفية المديونية)'
            : 'Prepaid Only (Debt Settlement)',
        className: 'bg-secondary/15 text-secondary border-secondary/35',
      };
    case 'salary_street_settlement':
      return {
        label:
          lang === 'ar'
            ? 'تصفية راتب من الشارع'
            : 'Salary Street Settlement',
        className: 'bg-sky-500/15 text-sky-400 border-sky-500/35',
      };
    case 'suspended_settlement':
      return {
        label:
          lang === 'ar'
            ? 'موقوف مؤقتاً للتصفية'
            : 'Suspended for Settlement',
        className: 'bg-tertiary/15 text-tertiary border-tertiary/35',
      };
    default:
      return {
        label:
          lang === 'ar'
            ? 'طبيعي (تستلم كل الطلبات)'
            : 'Normal (All Orders)',
        className: 'bg-primary/15 text-primary border-primary/35',
      };
  }
}

function getTxTypeLabel(type: WalletTxType, lang: Language): string {
  switch (type) {
    case 'cod_collection':
      return lang === 'ar' ? 'تحصيل COD / عُهدة' : 'COD Collection';
    case 'delivery_commission':
      return lang === 'ar' ? 'عمولة توصيل' : 'Delivery Commission';
    case 'merchant_out_of_pocket':
      return lang === 'ar' ? 'مدفوع من جيبي للتاجر' : 'Paid Out of Pocket';
    case 'settlement':
      return lang === 'ar' ? 'تصفية مالية' : 'Settlement';
    case 'salary':
      return lang === 'ar' ? 'راتب' : 'Salary';
    case 'bonus':
      return lang === 'ar' ? 'مكافأة' : 'Bonus';
    case 'advance':
      return lang === 'ar' ? 'سُلفة' : 'Advance';
    case 'deduction':
      return lang === 'ar' ? 'خصم' : 'Deduction';
    case 'shortage':
      return lang === 'ar' ? 'عجز' : 'Shortage';
    case 'admin_adjustment':
      return lang === 'ar' ? 'تعديل إداري' : 'Admin Adjustment';
    default:
      return lang === 'ar' ? 'حركة مالية' : 'Transaction';
  }
}

function formatTxDate(raw: string, lang: Language): string {
  if (!raw) return '';
  const dt = Date.parse(raw.replace(' ', 'T'));
  if (Number.isNaN(dt)) return raw;
  return new Date(dt).toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-US', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const WalletScreen: React.FC<WalletScreenProps> = ({
  wallet,
  currencySymbol,
  lang,
  loading,
  onRefresh,
}) => {
  const curr = wallet.currencySymbol || currencySymbol;
  const net = wallet.netBalance || 0;
  const isCredit = net > 0;
  const isDebit = net < 0;
  const absNet = Math.abs(net);
  const routingMeta = getRoutingBadgeMeta(wallet.financialRoutingMode, lang);

  // Credits («لك») — ensure every real item is rendered and sum matches totalCredit
  const commission = Math.abs(wallet.totalCommissionEarned || 0);
  const salaryBonus = Math.abs(wallet.totalSalaryBonus || 0);
  const outOfPocket = Math.abs(wallet.totalOutOfPocket || 0);
  const extraCredits = (wallet.extraCreditItems || []).filter((item) => Math.abs(item.amount) >= 0.005);
  const creditLinesSum =
    commission +
    salaryBonus +
    outOfPocket +
    extraCredits.reduce((sum, item) => sum + Math.abs(item.amount), 0);
  const totalCredit =
    typeof wallet.totalCredit === 'number' ? Math.abs(wallet.totalCredit) : creditLinesSum;
  const creditResidual = Math.round((totalCredit - creditLinesSum) * 100) / 100;
  const displayExtraCredits =
    creditResidual > 0.005
      ? [
          ...extraCredits,
          {
            key: 'unclassified_credit',
            label: lang === 'ar' ? 'بنود مستحقة أخرى' : 'Other Credits',
            amount: creditResidual,
          },
        ]
      : extraCredits;

  // Debits («عليك») — ensure every real item is rendered and sum matches totalDebit
  const codPending = Math.abs(wallet.totalCodCollected || 0);
  const advancesDeductions = Math.abs(wallet.totalAdvancesDeductions || 0);
  const shortage = Math.abs(wallet.totalShortage || 0);
  const extraDebits = (wallet.extraDebitItems || []).filter((item) => Math.abs(item.amount) >= 0.005);
  const debitLinesSum =
    codPending +
    advancesDeductions +
    shortage +
    extraDebits.reduce((sum, item) => sum + Math.abs(item.amount), 0);
  const totalDebit =
    typeof wallet.totalDebit === 'number' ? Math.abs(wallet.totalDebit) : debitLinesSum;
  const debitResidual = Math.round((totalDebit - debitLinesSum) * 100) / 100;
  const displayExtraDebits =
    debitResidual > 0.005
      ? [
          ...extraDebits,
          {
            key: 'unclassified_debit',
            label: lang === 'ar' ? 'التزامات وعُهد أخرى' : 'Other Debits',
            amount: debitResidual,
          },
        ]
      : extraDebits;

  return (
    <div className="max-w-2xl mx-auto px-3 sm:px-4 pt-3.5 sm:pt-4 pb-28 space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <div className="w-10 h-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] sm:text-base font-extrabold text-on-surface leading-snug">
              {lang === 'ar' ? 'المحفظة والكشف الموحّد' : 'Unified Courier Wallet'}
            </h2>
            <p className="text-[11px] text-on-surface-variant leading-snug">
              {lang === 'ar'
                ? 'تفاصيل لك وعليك والصافي النهائي'
                : 'Credits, debits, and final net statement'}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="min-h-[40px] px-3 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/35 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          <span>{lang === 'ar' ? 'تحديث' : 'Refresh'}</span>
        </button>
      </div>

      {/* Graceful Notice if wallet endpoint is not yet active */}
      {wallet.unavailable && (
        <div className="rounded-2xl bg-secondary/10 border border-secondary/30 p-3.5 flex items-start gap-2.5 text-xs text-secondary font-semibold leading-relaxed">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {lang === 'ar'
              ? 'تفاصيل المحفظة الذكية قيد التفعيل على الخادم حالياً؛ يتم عرض صافي التحصيل الحالي بأمان حتى استكمال الربط.'
              : 'Wallet ledger endpoint is not yet active on the server; showing a safe summary.'}
          </span>
        </div>
      )}

      {/* Hero Final Net Balance Card */}
      <section
        className={`rounded-3xl border p-5 space-y-4 shadow-md ${
          isCredit
            ? 'bg-primary/10 border-primary/40'
            : isDebit
              ? 'bg-tertiary/10 border-tertiary/40'
              : 'bg-surface-container-low border-outline-variant/40'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-bold text-on-surface-variant">
              {lang === 'ar' ? 'الصافي النهائي' : 'Final Net Balance'}
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <span
                className={`font-telemetry text-3xl font-extrabold tabular-nums ${
                  isCredit ? 'text-primary' : isDebit ? 'text-tertiary' : 'text-on-surface'
                }`}
              >
                {formatMoney(absNet)}
              </span>
              <span className="text-sm font-bold text-on-surface-variant">{curr}</span>
            </div>
          </div>

          <span
            className={`px-3.5 py-1.5 rounded-xl text-sm font-extrabold border shrink-0 ${
              isCredit
                ? 'bg-primary text-on-primary border-primary'
                : isDebit
                  ? 'bg-tertiary text-white border-tertiary'
                  : 'bg-surface-container-high text-on-surface border-outline-variant/40'
            }`}
          >
            {isCredit
              ? lang === 'ar'
                ? 'لك'
                : 'Credit'
              : isDebit
                ? lang === 'ar'
                  ? 'عليك'
                  : 'Due'
                : lang === 'ar'
                  ? 'متصفي'
                  : 'Settled'}
          </span>
        </div>

        {/* Contract Name, Settlement Cycle & Smart Financial Routing Badge */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-outline-variant/25">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-container-low border border-outline-variant/35 text-xs font-bold text-on-surface">
            <FileText className="w-3.5 h-3.5 text-primary shrink-0" />
            <span>
              {lang === 'ar' ? 'العقد:' : 'Contract:'}{' '}
              {wallet.contractName || (lang === 'ar' ? 'عقد افتراضي' : 'Default Contract')}
            </span>
          </span>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-container-low border border-outline-variant/35 text-xs font-bold text-on-surface">
            <CalendarClock className="w-3.5 h-3.5 text-primary shrink-0" />
            <span>
              {lang === 'ar' ? 'دورة التصفية:' : 'Cycle:'}{' '}
              {getCycleLabel(wallet.settlementCycle, lang, wallet.settlementCycleLabel)}
            </span>
          </span>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-extrabold ${routingMeta.className}`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>{routingMeta.label}</span>
          </span>
        </div>
      </section>

      {/* Unified Statement Breakdown: «لك» vs «عليك» */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {/* Credits Card («لك») */}
        <section className="rounded-2xl bg-surface-container-low border border-primary/30 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-outline-variant/25">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-primary/15 text-primary flex items-center justify-center">
                <ArrowDownLeft className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-extrabold text-primary">
                {lang === 'ar' ? 'لك (مستحقاتك)' : 'Credits (For You)'}
              </h3>
            </div>
            <span className="font-telemetry text-sm font-extrabold text-primary tabular-nums">
              +{formatMoney(totalCredit)} {curr}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-on-surface-variant font-bold">
                {lang === 'ar' ? 'عمولات التوصيل' : 'Commissions'}
              </span>
              <span className="font-telemetry font-extrabold text-on-surface tabular-nums shrink-0">
                {formatMoney(commission)} {curr}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-on-surface-variant font-bold">
                {lang === 'ar' ? 'راتب / مكافآت' : 'Salary / Bonuses'}
              </span>
              <span className="font-telemetry font-extrabold text-on-surface tabular-nums shrink-0">
                {formatMoney(salaryBonus)} {curr}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-on-surface-variant font-bold">
                {lang === 'ar' ? 'مدفوع للتاجر' : 'Paid to Merchant'}
              </span>
              <span className="font-telemetry font-extrabold text-on-surface tabular-nums shrink-0">
                {formatMoney(outOfPocket)} {curr}
              </span>
            </div>
            {displayExtraCredits.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 pt-1 border-t border-outline-variant/15"
              >
                <span className="text-primary font-bold leading-snug">{item.label}</span>
                <span className="font-telemetry font-extrabold text-primary tabular-nums shrink-0">
                  {formatMoney(item.amount)} {curr}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Debits Card («عليك») */}
        <section className="rounded-2xl bg-surface-container-low border border-tertiary/30 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-outline-variant/25 flex-wrap">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-tertiary/15 text-tertiary flex items-center justify-center shrink-0">
                <ArrowUpRight className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-extrabold text-tertiary">
                {lang === 'ar' ? 'عليك (التزاماتك)' : 'Debits (Owed)'}
              </h3>
            </div>
            <span className="font-telemetry text-sm font-extrabold text-tertiary tabular-nums shrink-0">
              -{formatMoney(totalDebit)} {curr}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-on-surface-variant font-bold leading-snug">
                {lang === 'ar' ? 'COD غير مورّد / عُهد' : 'Unremitted COD / Custody'}
              </span>
              <span className="font-telemetry font-extrabold text-on-surface tabular-nums shrink-0">
                {formatMoney(codPending)} {curr}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-on-surface-variant font-bold leading-snug">
                {lang === 'ar' ? 'سُلف / خصومات' : 'Advances / Deductions'}
              </span>
              <span className="font-telemetry font-extrabold text-on-surface tabular-nums shrink-0">
                {formatMoney(advancesDeductions)} {curr}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-on-surface-variant font-bold leading-snug">
                {lang === 'ar' ? 'عجز' : 'Shortage'}
              </span>
              <span className="font-telemetry font-extrabold text-on-surface tabular-nums shrink-0">
                {formatMoney(shortage)} {curr}
              </span>
            </div>
            {displayExtraDebits.map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 pt-1 border-t border-outline-variant/15"
              >
                <span className="text-tertiary font-bold leading-snug">{item.label}</span>
                <span className="font-telemetry font-extrabold text-tertiary tabular-nums shrink-0">
                  {formatMoney(item.amount)} {curr}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Transactions Ledger */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-extrabold text-on-surface">
          <Banknote className="w-4 h-4 text-primary" />
          <span>{lang === 'ar' ? 'سجل الحركات المالية' : 'Wallet Transactions'}</span>
        </div>

        {loading && wallet.transactions.length === 0 ? (
          <div className="space-y-2">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-16 rounded-2xl bg-surface-container-low border border-outline-variant/30 animate-pulse"
              />
            ))}
          </div>
        ) : wallet.transactions.length === 0 ? (
          <div className="rounded-2xl bg-surface-container-low border border-dashed border-outline-variant/40 p-7 text-center text-xs text-on-surface-variant">
            {lang === 'ar'
              ? 'لا توجد حركات مالية مسجلة حتى الآن.'
              : 'No wallet transactions recorded yet.'}
          </div>
        ) : (
          <div className="space-y-2">
            {wallet.transactions.map((tx) => {
              const isPos = tx.direction === 'credit' || tx.amount > 0;
              return (
                <article
                  key={tx.id}
                  className="rounded-2xl bg-surface-container-low border border-outline-variant/30 p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                        isPos ? 'bg-primary/14 text-primary' : 'bg-tertiary/14 text-tertiary'
                      }`}
                    >
                      {isPos ? (
                        <ArrowDownLeft className="w-4.5 h-4.5" />
                      ) : (
                        <ArrowUpRight className="w-4.5 h-4.5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-on-surface truncate">
                        {tx.typeLabel || getTxTypeLabel(tx.type, lang)}
                      </p>
                      {tx.description && (
                        <p className="text-[11px] text-on-surface-variant truncate mt-0.5">
                          {tx.description}
                        </p>
                      )}
                      {tx.createdAt && (
                        <p className="text-[10px] text-on-surface-variant/80 mt-0.5">
                          {formatTxDate(tx.createdAt, lang)}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="text-end shrink-0">
                    <p
                      className={`font-telemetry text-sm font-extrabold tabular-nums ${
                        isPos ? 'text-primary' : 'text-tertiary'
                      }`}
                      dir="ltr"
                    >
                      {isPos ? '+' : '-'}
                      {formatMoney(Math.abs(tx.amount))} {curr}
                    </p>
                    {tx.trackingNumber && (
                      <p className="font-telemetry text-[10px] text-on-surface-variant" dir="ltr">
                        #{tx.trackingNumber}
                      </p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
