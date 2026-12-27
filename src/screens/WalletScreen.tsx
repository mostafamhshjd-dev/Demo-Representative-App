import React from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  CalendarClock,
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

function getCycleLabel(cycle: SettlementCycle, lang: Language): string {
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
      return lang === 'ar' ? 'تحصيل COD' : 'COD Collection';
    case 'delivery_commission':
      return lang === 'ar' ? 'عمولة توصيل' : 'Delivery Commission';
    case 'merchant_out_of_pocket':
      return lang === 'ar' ? 'مدفوع من جيبي للتاجر' : 'Paid Out of Pocket';
    case 'settlement':
      return lang === 'ar' ? 'تصفية مالية' : 'Settlement';
    case 'salary':
      return lang === 'ar' ? 'راتب' : 'Salary';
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

  return (
    <div className="max-w-2xl mx-auto px-4 pt-4 pb-28 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-on-surface truncate">
              {lang === 'ar' ? 'المحفظة (لك / عليك)' : 'Courier Wallet'}
            </h2>
            <p className="text-[11px] text-on-surface-variant truncate">
              {lang === 'ar' ? 'الرصيد الصافي وسجل الحركات المالية' : 'Net balance & financial ledger'}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="min-h-[40px] px-3 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/35 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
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

      {/* Hero Net Balance Card */}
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
              {lang === 'ar' ? 'صافي الرصيد الحالي' : 'Current Net Balance'}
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

        {/* Settlement Cycle + Smart Financial Routing Status */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-outline-variant/25">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-container-low border border-outline-variant/35 text-xs font-bold text-on-surface">
            <CalendarClock className="w-3.5 h-3.5 text-primary shrink-0" />
            <span>
              {lang === 'ar' ? 'دورة التصفية:' : 'Cycle:'}{' '}
              {getCycleLabel(wallet.settlementCycle, lang)}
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

      {/* Summary Tiles */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-surface-container-low border border-outline-variant/30 p-3 text-center">
          <p className="text-[10px] font-bold text-on-surface-variant">
            {lang === 'ar' ? 'تحصيل COD' : 'COD'}
          </p>
          <p className="font-telemetry text-sm font-extrabold text-on-surface tabular-nums mt-1">
            {formatMoney(wallet.totalCodCollected)} {curr}
          </p>
        </div>
        <div className="rounded-2xl bg-surface-container-low border border-outline-variant/30 p-3 text-center">
          <p className="text-[10px] font-bold text-on-surface-variant">
            {lang === 'ar' ? 'العمولات' : 'Commission'}
          </p>
          <p className="font-telemetry text-sm font-extrabold text-primary tabular-nums mt-1">
            {formatMoney(wallet.totalCommissionEarned)} {curr}
          </p>
        </div>
        <div className="rounded-2xl bg-surface-container-low border border-outline-variant/30 p-3 text-center">
          <p className="text-[10px] font-bold text-on-surface-variant">
            {lang === 'ar' ? 'مدفوع من جيبي' : 'Out of Pocket'}
          </p>
          <p className="font-telemetry text-sm font-extrabold text-secondary tabular-nums mt-1">
            {formatMoney(wallet.totalOutOfPocket)} {curr}
          </p>
        </div>
      </div>

      {/* Transactions Ledger */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-extrabold text-on-surface">
          <Banknote className="w-4 h-4 text-primary" />
          <span>{lang === 'ar' ? 'سجل حركات المحفظة' : 'Wallet Transactions'}</span>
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
