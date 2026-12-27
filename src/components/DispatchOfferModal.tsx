import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  MapPin,
  Navigation,
  Package,
  PlusCircle,
  Route,
  Store,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { DispatchOffer, FinancialRoutingMode, Language } from '../types/courier';
import { formatDistance } from '../utils/geo';
import { formatMoney } from '../utils/formatMoney';
import { t } from '../i18n/translations';

interface DispatchOfferModalProps {
  offer: DispatchOffer | null;
  currencySymbol: string;
  lang: Language;
  submittingAction: 'accept' | 'reject' | null;
  financialRoutingMode?: FinancialRoutingMode;
  onRespond: (offer: DispatchOffer, action: 'accept' | 'reject') => void;
  onExpire: (offer: DispatchOffer) => void;
}

export const DispatchOfferModal: React.FC<DispatchOfferModalProps> = ({
  offer,
  currencySymbol,
  lang,
  submittingAction,
  financialRoutingMode,
  onRespond,
  onExpire,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const expiredFiredForIdRef = useRef<string | null>(null);
  const lockedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!offer) {
      expiredFiredForIdRef.current = null;
      lockedRef.current = false;
      return;
    }
    setNowMs(Date.now());
    lockedRef.current = false;

    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowMs(current);
      if (current >= offer.expiresAtMs && expiredFiredForIdRef.current !== offer.id) {
        expiredFiredForIdRef.current = offer.id;
        onExpire(offer);
      }
    }, 250);

    return () => window.clearInterval(timer);
  }, [offer, onExpire]);

  useEffect(() => {
    if (!submittingAction) {
      lockedRef.current = false;
    }
  }, [submittingAction]);

  const remainingMs = offer ? Math.max(0, offer.expiresAtMs - nowMs) : 0;
  const remainingSec = Math.ceil(remainingMs / 1000);
  const progressPct = useMemo(() => {
    if (!offer) return 0;
    const totalMs = Math.max(1000, offer.ttlSeconds * 1000);
    return Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));
  }, [offer, remainingMs]);

  if (!offer) return null;

  const isAddon = offer.offerType === 'addon';
  const isUrgent = remainingSec <= 10;
  const isBusy = Boolean(submittingAction);
  const displayCurrency = offer.currencySymbol || currencySymbol;

  const formatTimer = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    if (mins > 0) {
      return `${mins}:${String(rem).padStart(2, '0')}`;
    }
    return `${rem}s`;
  };

  const handleAction = (action: 'accept' | 'reject') => {
    if (isBusy || lockedRef.current) return;
    lockedRef.current = true;
    onRespond(offer, action);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dispatch-offer-title"
    >
      <div className="w-full max-w-md rounded-3xl bg-surface-container-low border border-outline-variant/50 shadow-2xl overflow-hidden animate-slide-up">
        {/* Live Countdown Progress Bar */}
        <div className="h-1.5 w-full bg-surface-container-high overflow-hidden">
          <div
            className={`h-full transition-[width] duration-200 ease-linear ${
              isUrgent ? 'bg-tertiary' : isAddon ? 'bg-secondary' : 'bg-primary'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="p-5 space-y-4">
          {/* Header: Offer Type + Live Countdown */}
          <div className="flex items-center justify-between gap-3">
            <div
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold border ${
                isAddon
                  ? 'bg-secondary/15 text-secondary border-secondary/35'
                  : 'bg-primary/15 text-primary border-primary/35'
              }`}
            >
              {isAddon ? (
                <PlusCircle className="w-4 h-4 shrink-0" />
              ) : (
                <Zap className="w-4 h-4 shrink-0" />
              )}
              <span id="dispatch-offer-title">
                {offer.offerTypeLabel ||
                  (isAddon ? t(lang, 'dispatchOfferAddon') : t(lang, 'dispatchOfferNew'))}
              </span>
            </div>

            <div
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl font-telemetry font-extrabold text-sm tabular-nums border ${
                isUrgent
                  ? 'bg-tertiary/15 text-tertiary border-tertiary/40 animate-pulse'
                  : 'bg-surface-container-high text-on-surface border-outline-variant/40'
              }`}
              dir="ltr"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{formatTimer(remainingSec)}</span>
            </div>
          </div>

          {/* Merchant Info Card (ONLY merchant details + distance before pickup) */}
          <div className="rounded-2xl bg-surface-container border border-outline-variant/35 p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-primary/12 text-primary flex items-center justify-center shrink-0">
                  <Store className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-base text-on-surface leading-snug truncate">
                    {offer.merchantName || (lang === 'ar' ? 'التاجر' : 'Merchant')}
                  </p>
                  {offer.merchantAddress && (
                    <p className="text-xs text-on-surface-variant mt-0.5 flex items-start gap-1 leading-relaxed">
                      <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-outline" />
                      <span className="line-clamp-2">{offer.merchantAddress}</span>
                    </p>
                  )}
                </div>
              </div>
              {offer.distanceToMerchantKm !== null && (
                <div className="shrink-0 text-end">
                  <span className="block text-[10px] text-on-surface-variant font-medium">
                    {t(lang, 'dispatchDistanceToMerchant')}
                  </span>
                  <span className="inline-block font-telemetry text-sm font-extrabold text-primary tabular-nums mt-0.5">
                    {formatDistance(offer.distanceToMerchantKm, lang)}
                  </span>
                </div>
              )}
            </div>

            {/* General Area ONLY (no detailed customer address or phone before pickup) */}
            {offer.generalArea && (
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-outline-variant/25 text-xs">
                <span className="inline-flex items-center gap-1.5 text-on-surface-variant font-medium">
                  <Navigation className="w-3.5 h-3.5 text-secondary shrink-0" />
                  <span>{t(lang, 'dispatchGeneralArea')}</span>
                </span>
                <span className="font-bold text-on-surface truncate">{offer.generalArea}</span>
              </div>
            )}
          </div>

          {/* Key Telemetry Metrics: Ready Orders Count + Total COD */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl bg-surface-container border border-outline-variant/30 p-3 flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-surface-container-high text-on-surface flex items-center justify-center shrink-0">
                <Package className="w-4.5 h-4.5" />
              </div>
              <div>
                <p className="text-[11px] text-on-surface-variant font-medium">
                  {t(lang, 'dispatchReadyOrdersCount')}
                </p>
                <p className="font-telemetry text-lg font-extrabold text-on-surface tabular-nums leading-tight">
                  {offer.ordersCount}
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-primary/10 border border-primary/25 p-3 flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
                <Wallet className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-on-surface-variant font-medium">
                  {t(lang, 'dispatchTotalCod')}
                </p>
                <p className="font-telemetry text-lg font-extrabold text-primary tabular-nums leading-tight truncate">
                  {formatMoney(offer.totalCod)} {displayCurrency}
                </p>
              </div>
            </div>
          </div>

          {/* Calm prepaid_only financial routing notice (no confusing financial badges) */}
          {(offer.financialRoutingMode === 'prepaid_only' ||
            financialRoutingMode === 'prepaid_only') && (
            <div className="px-3 py-2 rounded-xl bg-secondary/10 border border-secondary/30 text-secondary text-xs font-semibold text-center leading-relaxed">
              {lang === 'ar'
                ? 'تصلك حالياً طلبات مدفوعة مسبقاً لتصفية المديونية'
                : 'You are currently receiving prepaid orders to settle your balance'}
            </div>
          )}

          {/* ≤ 10 km cluster gap guarantee badge */}
          <div className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-primary/8 border border-primary/25 text-primary text-xs font-bold">
            <Route className="w-4 h-4 shrink-0" />
            <span>{t(lang, 'dispatchClusterGapBadge', { km: offer.maxGapKm })}</span>
          </div>

          {/* Privacy Note: Detailed customer address & mobile unlock ONLY after pickup */}
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-surface-container border border-outline-variant/25 text-[11px] text-on-surface-variant">
            <Lock className="w-3.5 h-3.5 shrink-0 text-outline" />
            <span>{t(lang, 'dispatchPrivacyNote')}</span>
          </div>

          {/* Action Buttons: Big Green Accept + Reject */}
          <div className="grid grid-cols-[1fr_auto] gap-2.5 pt-1">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleAction('accept')}
              className="min-h-[56px] px-6 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary font-extrabold text-base flex items-center justify-center gap-2 shadow-lg shadow-primary/25 transition-all active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
            >
              {submittingAction === 'accept' ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>{t(lang, 'dispatchAccepting')}</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-5 h-5" />
                  <span>{lang === 'ar' ? 'قبول الطلب' : t(lang, 'dispatchAcceptBtn')}</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleAction('reject')}
              className="min-h-[56px] px-5 rounded-2xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/45 font-bold text-sm flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {submittingAction === 'reject' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <X className="w-4 h-4" />
              )}
              <span>
                {submittingAction === 'reject'
                  ? t(lang, 'dispatchRejecting')
                  : lang === 'ar'
                    ? 'تخطّي'
                    : 'Skip'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
