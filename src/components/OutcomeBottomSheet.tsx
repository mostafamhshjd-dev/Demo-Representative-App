import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Camera,
  CheckCircle2,
  ChevronDown,
  Clock,
  Loader2,
  Minus,
  Plus,
  SlidersHorizontal,
  X,
  XCircle,
} from 'lucide-react';
import {
  DeliveryOutcome,
  GeoPoint,
  Language,
  ReturnShippingPayer,
  ShipmentTask,
} from '../types/courier';
import { t } from '../i18n/translations';
import { POSTPONE_REASONS, RETURN_REASONS } from '../data/previewData';

export interface OutcomeSubmissionPayload {
  shipment_id: string;
  tracking_number: string;
  status: DeliveryOutcome;
  collected_amount?: number;
  return_shipping_payer?: ReturnShippingPayer;
  collected_shipping_amount?: number;
  delivered_pieces?: number;
  returned_pieces?: number;
  reason?: string;
  postpone_date?: string;
  notes?: string;
  proof_photo_name?: string;
  lat: number;
  lng: number;
  delivered_lat?: number;
  delivered_lng?: number;
  courier_user_id?: string;
}

interface OutcomeBottomSheetProps {
  open: boolean;
  shipment: ShipmentTask | null;
  currencySymbol?: string;
  courierLocation: GeoPoint;
  lang: Language;
  submitting: boolean;
  initialOutcome?: DeliveryOutcome;
  onClose: () => void;
  onSubmit: (payload: OutcomeSubmissionPayload) => Promise<void>;
  onNotify?: (message: string, variant?: 'success' | 'info' | 'error') => void;
}

async function resolveCurrentGpsCoords(fallback: GeoPoint): Promise<{ lat: number; lng: number }> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return { lat: fallback.lat, lng: fallback.lng };
  }

  return new Promise((resolve) => {
    let settled = false;
    const done = (lat: number, lng: number) => {
      if (settled) return;
      settled = true;
      resolve({ lat, lng });
    };

    const timer = window.setTimeout(() => {
      done(fallback.lat, fallback.lng);
    }, 2500);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          window.clearTimeout(timer);
          done(pos.coords.latitude, pos.coords.longitude);
        },
        () => {
          window.clearTimeout(timer);
          done(fallback.lat, fallback.lng);
        },
        {
          enableHighAccuracy: true,
          maximumAge: 15_000,
          timeout: 2200,
        }
      );
    } catch {
      window.clearTimeout(timer);
      done(fallback.lat, fallback.lng);
    }
  });
}

export const OutcomeBottomSheet: React.FC<OutcomeBottomSheetProps> = ({
  open,
  shipment,
  currencySymbol,
  courierLocation,
  lang,
  submitting,
  initialOutcome = 'delivered',
  onClose,
  onSubmit,
}) => {
  const [outcome, setOutcome] = useState<DeliveryOutcome>('delivered');
  const [collectedAmount, setCollectedAmount] = useState<string>('');
  const [returnShippingPayer, setReturnShippingPayer] = useState<ReturnShippingPayer | null>(null);
  const [collectedShippingAmount, setCollectedShippingAmount] = useState<string>('');
  const [deliveredPieces, setDeliveredPieces] = useState<number>(1);
  const [reason, setReason] = useState<string>('');
  const [postponeDate, setPostponeDate] = useState<string>(() => {
    const tomorrow = new Date(Date.now() + 86400000);
    return tomorrow.toISOString().slice(0, 10);
  });
  const [notes, setNotes] = useState<string>('');
  const [proofPreview, setProofPreview] = useState<string | null>(null);
  const [proofName, setProofName] = useState<string>('');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastShipmentIdRef = useRef<string | null>(null);
  const freshGpsRef = useRef<{ lat: number; lng: number; at: number } | null>(null);

  // Sync defaults when opening for a new shipment or reopening after close
  if (!open && lastShipmentIdRef.current !== null) {
    lastShipmentIdRef.current = null;
  }
  if (open && shipment && lastShipmentIdRef.current !== shipment.id) {
    lastShipmentIdRef.current = shipment.id;
    setOutcome(initialOutcome || 'delivered');
    setCollectedAmount('');
    setReturnShippingPayer(null);
    setCollectedShippingAmount('');
    setDeliveredPieces(1);
    setReason(
      initialOutcome === 'postponed'
        ? POSTPONE_REASONS[lang][0]
        : initialOutcome === 'full_return'
          ? RETURN_REASONS[lang][0]
          : ''
    );
    setNotes('');
    setProofPreview(null);
    setProofName('');
    setValidationError(null);
  }

  // Silently refresh current GPS fix while sheet is open so coordinates are immediately ready on confirm
  useEffect(() => {
    if (!open) return;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return;

    let cancelled = false;
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (cancelled) return;
          freshGpsRef.current = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            at: Date.now(),
          };
        },
        () => {
          // Silent fallback to courierLocation
        },
        {
          enableHighAccuracy: true,
          maximumAge: 10_000,
          timeout: 5000,
        }
      );
    } catch {
      // Ignore
    }

    return () => {
      cancelled = true;
    };
  }, [open, shipment?.id]);

  if (!open || !shipment) return null;

  const curr = currencySymbol || shipment.currencySymbol || t(lang, 'currency');
  const totalPieces = Math.max(1, shipment.itemsCount || 1);
  const maxDelivered = totalPieces > 1 ? totalPieces - 1 : 99;
  const safeDelivered = Math.min(Math.max(1, deliveredPieces), maxDelivered);
  const returnedPieces =
    totalPieces > 1
      ? Math.max(1, totalPieces - safeDelivered)
      : Math.max(1, totalPieces - safeDelivered || 1);

  const parsedCollected = collectedAmount.trim() === '' ? NaN : Number(collectedAmount);
  const numericCollected =
    !Number.isNaN(parsedCollected) && parsedCollected >= 0 ? parsedCollected : 0;
  const remainingReturnAmount = Math.max(0, shipment.codAmount - numericCollected);

  const shippingFee = Math.max(0, shipment.shippingFee ?? 0);
  const parsedShippingCollected =
    collectedShippingAmount.trim() === '' ? NaN : Number(collectedShippingAmount);
  const isCustomerShippingAmountValid =
    shippingFee > 0 &&
    Number.isFinite(parsedShippingCollected) &&
    parsedShippingCollected > 0 &&
    parsedShippingCollected <= shippingFee;
  const safeShippingCollected =
    Number.isFinite(parsedShippingCollected) && parsedShippingCollected > 0
      ? Math.min(parsedShippingCollected, shippingFee)
      : 0;
  const merchantShippingRemainder = Math.max(
    0,
    Math.round((shippingFee - safeShippingCollected) * 100) / 100
  );
  const customerShippingInlineError =
    outcome === 'full_return' && returnShippingPayer === 'customer'
      ? shippingFee <= 0
        ? t(lang, 'returnShippingNoFeeError')
        : collectedShippingAmount.trim() === '' ||
            Number.isNaN(parsedShippingCollected) ||
            parsedShippingCollected <= 0 ||
            parsedShippingCollected > shippingFee
          ? t(lang, 'returnShippingCustomerInvalid', {
              total: shippingFee.toLocaleString('en-US', { maximumFractionDigits: 2 }),
              currency: curr,
            })
          : null
      : null;

  const isFullReturnSubmitDisabled =
    outcome === 'full_return' &&
    (!returnShippingPayer ||
      (returnShippingPayer === 'customer' && !isCustomerShippingAmountValid));

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProofName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProofPreview(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const outcomeOptions: Array<{
    id: DeliveryOutcome;
    label: string;
    icon: React.ReactNode;
    accentClass: string;
  }> = [
    {
      id: 'delivered',
      label: t(lang, 'outcomeDelivered'),
      icon: <CheckCircle2 className="w-5 h-5 text-primary shrink-0" />,
      accentClass: 'bg-primary/15 border-primary/50 text-on-surface',
    },
    {
      id: 'partial_return',
      label: t(lang, 'outcomePartial'),
      icon: <ArrowLeftRight className="w-5 h-5 text-secondary shrink-0" />,
      accentClass: 'bg-secondary/15 border-secondary/50 text-on-surface',
    },
    {
      id: 'full_return',
      label: t(lang, 'outcomeFullReturn'),
      icon: <XCircle className="w-5 h-5 text-tertiary shrink-0" />,
      accentClass: 'bg-tertiary/15 border-tertiary/50 text-on-surface',
    },
    {
      id: 'postponed',
      label: t(lang, 'outcomePostponed'),
      icon: <Clock className="w-5 h-5 text-secondary shrink-0" />,
      accentClass: 'bg-secondary/15 border-secondary/40 text-on-surface',
    },
  ];

  const activeOutcomeLabel =
    outcomeOptions.find((o) => o.id === outcome)?.label || t(lang, 'outcomeDelivered');

  const reasonsList =
    outcome === 'postponed' ? POSTPONE_REASONS[lang] : RETURN_REASONS[lang];

  const handleSubmit = async () => {
    setValidationError(null);

    if (outcome === 'partial_return') {
      if (shipment.codAmount > 0) {
        if (
          Number.isNaN(parsedCollected) ||
          parsedCollected <= 0 ||
          parsedCollected >= shipment.codAmount
        ) {
          setValidationError(
            t(lang, 'partialAmountInvalid', {
              total: shipment.codAmount.toLocaleString('en-US'),
              currency: curr,
            })
          );
          return;
        }
      }
      if (!Number.isFinite(safeDelivered) || safeDelivered < 1) {
        setValidationError(t(lang, 'partialPiecesInvalid'));
        return;
      }
    }

    if (outcome === 'full_return') {
      if (!returnShippingPayer) {
        setValidationError(t(lang, 'returnShippingSelectPrompt'));
        return;
      }
      if (returnShippingPayer === 'customer' && !isCustomerShippingAmountValid) {
        setValidationError(
          customerShippingInlineError ||
            t(lang, 'returnShippingCustomerInvalid', {
              total: shippingFee.toLocaleString('en-US', { maximumFractionDigits: 2 }),
              currency: curr,
            })
        );
        return;
      }
    }

    setLocating(true);
    let coords: { lat: number; lng: number };
    try {
      const cached = freshGpsRef.current;
      if (cached && Date.now() - cached.at < 30_000) {
        coords = { lat: cached.lat, lng: cached.lng };
      } else {
        coords = await resolveCurrentGpsCoords(courierLocation);
      }
    } finally {
      setLocating(false);
    }

    const payload: OutcomeSubmissionPayload = {
      shipment_id: shipment.id,
      tracking_number: shipment.trackingNumber,
      status: outcome,
      notes: notes.trim() || undefined,
      proof_photo_name: proofName || undefined,
      lat: coords.lat,
      lng: coords.lng,
      delivered_lat: coords.lat,
      delivered_lng: coords.lng,
    };

    if (outcome === 'delivered') {
      payload.collected_amount = shipment.isPrepaid ? 0 : shipment.codAmount;
    } else if (outcome === 'partial_return') {
      payload.collected_amount = shipment.codAmount > 0 ? numericCollected : 0;
      payload.delivered_pieces = safeDelivered;
      payload.returned_pieces = returnedPieces;
      if (reason.trim()) {
        payload.reason = reason.trim();
      }
    } else if (outcome === 'full_return') {
      payload.collected_amount = 0;
      payload.returned_pieces = totalPieces;
      payload.reason = reason || reasonsList[0];
      payload.return_shipping_payer = returnShippingPayer!;
      if (returnShippingPayer === 'customer') {
        payload.collected_shipping_amount = parsedShippingCollected;
      }
    } else if (outcome === 'postponed') {
      payload.reason = reason || reasonsList[0];
      payload.postpone_date = postponeDate;
    }

    await onSubmit(payload);
  };

  const isBusy = submitting || locating;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-black/75 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={t(lang, 'recordOutcomeTitle')}
      onClick={onClose}
    >
      <aside
        className="w-full max-w-2xl mx-auto flex flex-col max-h-[90dvh] bg-surface-container-high rounded-t-3xl border-t border-x border-outline-variant/40 shadow-[0_-12px_48px_rgba(0,0,0,0.65)] overflow-hidden animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag Handle & Header */}
        <div className="w-full flex flex-col items-center pt-3 pb-2 px-4 bg-surface-container-high shrink-0 border-b border-outline-variant/25">
          <div className="w-12 h-1.5 rounded-full bg-outline-variant/70 mb-3" />
          <div className="w-full flex items-center justify-between gap-3 pb-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full bg-primary/15 flex items-center justify-center text-primary shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div className="flex flex-col min-w-0">
                <h2 className="font-display text-lg font-bold text-on-surface truncate">
                  {t(lang, 'recordOutcomeTitle')}
                </h2>
                <span className="text-xs text-on-surface-variant">
                  {t(lang, 'shipmentLabel')}{' '}
                  <span className="font-telemetry text-primary font-bold" dir="ltr">
                    #{shipment.trackingNumber}
                  </span>
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t(lang, 'close')}
              className="w-10 h-10 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Form Body */}
        <div className="overflow-y-auto px-4 space-y-4 py-4">
          {/* 4-Outcome Radio Grid */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-on-surface-variant block">
              {t(lang, 'fieldDeliveryStatus')}
            </label>
            <div className="grid grid-cols-2 gap-2.5" role="radiogroup">
              {outcomeOptions.map((opt) => {
                const selected = outcome === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => {
                      setOutcome(opt.id);
                      setValidationError(null);
                      setReturnShippingPayer(null);
                      setCollectedShippingAmount('');
                      if (opt.id === 'postponed') {
                        setReason(POSTPONE_REASONS[lang][0]);
                      } else if (opt.id === 'full_return') {
                        setReason(RETURN_REASONS[lang][0]);
                      } else {
                        setReason('');
                      }
                    }}
                    className={`flex items-center justify-between p-3.5 min-h-[52px] rounded-2xl border transition-all cursor-pointer ${
                      selected
                        ? `${opt.accentClass} shadow-sm`
                        : 'bg-surface-container border-outline-variant/25 text-on-surface-variant hover:bg-surface-container-highest'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {opt.icon}
                      <span className="text-xs sm:text-sm font-bold truncate">{opt.label}</span>
                    </div>
                    <span
                      className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                        selected ? 'bg-primary' : 'bg-surface-container-highest'
                      }`}
                    >
                      {selected && <span className="w-1.5 h-1.5 rounded-full bg-on-primary" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Partial Delivery Dynamic Settlement Block */}
          {outcome === 'partial_return' && (
            <div className="bg-surface-container p-4 rounded-2xl border border-outline-variant/25 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-secondary" />
                  <span className="text-sm font-bold text-on-surface">
                    {t(lang, 'partialSettlementTitle')}
                  </span>
                </div>
                <span className="text-xs font-semibold text-secondary tabular-nums">
                  {t(lang, 'totalParcelPieces', { count: totalPieces })}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* 1. Cash Collected from Customer (Required > 0 & < Total COD when COD > 0) */}
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="partial-collected-input"
                    className="text-xs text-on-surface-variant font-semibold flex items-center justify-between gap-1"
                  >
                    <span>{t(lang, 'actualCashCollected', { currency: curr })}</span>
                    {shipment.codAmount > 0 && (
                      <span className="text-[11px] font-bold text-secondary">*</span>
                    )}
                  </label>
                  <div className="flex items-center justify-between bg-surface-container-high border border-outline-variant/35 focus-within:border-secondary px-3 h-13 rounded-xl">
                    <input
                      id="partial-collected-input"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={Math.max(shipment.codAmount, 99999)}
                      step="any"
                      value={collectedAmount}
                      placeholder={
                        shipment.codAmount > 0
                          ? lang === 'ar'
                            ? `أقل من ${shipment.codAmount}`
                            : `< ${shipment.codAmount}`
                          : '0'
                      }
                      onChange={(e) => {
                        setCollectedAmount(e.target.value);
                        setValidationError(null);
                      }}
                      className="w-full bg-transparent font-telemetry text-xl font-bold text-secondary focus:outline-none tabular-nums placeholder:text-xs placeholder:font-sans placeholder:text-on-surface-variant/50"
                      dir="ltr"
                    />
                    <span className="text-xs font-bold text-secondary shrink-0 ms-1">
                      {curr}
                    </span>
                  </div>
                </div>

                {/* 2. Delivered Pieces Stepper (Required) */}
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs text-on-surface-variant font-semibold flex items-center justify-between gap-1">
                    <span>{t(lang, 'deliveredPiecesCount')}</span>
                    <span className="text-[11px] font-bold text-primary">*</span>
                  </label>
                  <div className="flex items-center justify-between bg-surface-container-high border border-outline-variant/35 px-2 h-13 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setDeliveredPieces((p) => Math.max(1, p - 1))}
                      aria-label="Decrease delivered pieces"
                      className="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center text-on-surface hover:bg-surface-container-highest active:scale-95 transition cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="font-telemetry text-lg font-bold text-primary tabular-nums">
                      {safeDelivered}{' '}
                      <span className="text-xs font-sans font-medium text-on-surface-variant">
                        {t(lang, 'pieceUnit')}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setDeliveredPieces((p) => Math.min(maxDelivered, p + 1))}
                      aria-label="Increase delivered pieces"
                      className="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center text-on-surface hover:bg-surface-container-highest active:scale-95 transition cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Live Instant Summary Card */}
              <div className="p-3.5 rounded-xl bg-surface-container-low border border-secondary/35 space-y-1.5 text-xs sm:text-sm">
                <div className="flex items-center justify-between gap-2 font-bold text-primary">
                  <span className="tabular-nums">
                    • {t(lang, 'partialSummaryCollected', {
                      amount: numericCollected.toLocaleString('en-US'),
                      currency: curr,
                    })}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 font-semibold text-secondary">
                  <span className="tabular-nums">
                    • {t(lang, 'partialSummaryReturned', {
                      count: returnedPieces,
                      amount: remainingReturnAmount.toLocaleString('en-US'),
                      currency: curr,
                    })}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Mandatory 3-Option Return Shipping Fee Section for Full Return */}
          {outcome === 'full_return' && (
            <div className="bg-surface-container p-4 rounded-2xl border border-tertiary/35 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-bold text-on-surface">
                    {t(lang, 'returnShippingSectionTitle')}
                  </span>
                  <span className="text-xs font-bold text-tertiary">*</span>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-tertiary/15 border border-tertiary/30 text-tertiary text-xs font-bold tabular-nums">
                  {t(lang, 'returnShippingFeeTotal', {
                    amount: shippingFee.toLocaleString('en-US', { maximumFractionDigits: 2 }),
                    currency: curr,
                  })}
                </span>
              </div>

              {!returnShippingPayer && (
                <p className="text-[11px] font-semibold text-on-surface-variant">
                  {t(lang, 'returnShippingSelectPrompt')}
                </p>
              )}

              <div className="space-y-2.5" role="radiogroup" aria-label={t(lang, 'returnShippingSectionTitle')}>
                {/* Option 1: Collect from Customer (Full or Partial) */}
                <div
                  className={`rounded-2xl border transition-all ${
                    returnShippingPayer === 'customer'
                      ? 'bg-primary/10 border-primary/60 shadow-sm'
                      : 'bg-surface-container-high border-outline-variant/30 hover:border-outline-variant/60'
                  }`}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={returnShippingPayer === 'customer'}
                    onClick={() => {
                      setReturnShippingPayer('customer');
                      setCollectedShippingAmount(shippingFee > 0 ? String(shippingFee) : '');
                      setValidationError(null);
                    }}
                    className="w-full flex items-start justify-between gap-3 p-3.5 text-start cursor-pointer"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <span className="text-xs sm:text-sm font-bold text-on-surface block">
                        {t(lang, 'returnShippingCustomerTitle')}
                      </span>
                      {shippingFee <= 0 && (
                        <span className="text-[11px] text-error block">
                          {t(lang, 'returnShippingNoFeeError')}
                        </span>
                      )}
                    </div>
                    <span
                      className={`mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                        returnShippingPayer === 'customer'
                          ? 'bg-primary'
                          : 'bg-surface-container-highest'
                      }`}
                    >
                      {returnShippingPayer === 'customer' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-on-primary" />
                      )}
                    </span>
                  </button>

                  {returnShippingPayer === 'customer' && (
                    <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-outline-variant/20">
                      <div className="flex flex-col gap-1.5 pt-2">
                        <label
                          htmlFor="return-shipping-collected-input"
                          className="text-xs font-semibold text-on-surface-variant flex items-center justify-between gap-2"
                        >
                          <span>
                            {t(lang, 'returnShippingCustomerInputLabel', { currency: curr })}
                          </span>
                          <span className="text-[11px] font-bold text-primary">*</span>
                        </label>
                        <div className="flex items-center justify-between bg-surface-container-high border border-primary/45 focus-within:border-primary px-3 h-12 rounded-xl">
                          <input
                            id="return-shipping-collected-input"
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={shippingFee}
                            step="any"
                            value={collectedShippingAmount}
                            onChange={(e) => {
                              setCollectedShippingAmount(e.target.value);
                              setValidationError(null);
                            }}
                            className="w-full bg-transparent font-telemetry text-lg font-bold text-primary focus:outline-none tabular-nums"
                            dir="ltr"
                          />
                          <span className="text-xs font-bold text-primary shrink-0 ms-1">
                            {curr}
                          </span>
                        </div>
                      </div>

                      {customerShippingInlineError ? (
                        <div className="px-3 py-2 rounded-xl bg-error-container/30 border border-error/40 text-error text-xs font-semibold flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>{customerShippingInlineError}</span>
                        </div>
                      ) : (
                        <div className="px-3 py-2.5 rounded-xl bg-surface-container-low border border-primary/35 text-xs font-semibold text-primary leading-relaxed tabular-nums">
                          {t(lang, 'returnShippingCustomerLivePreview', {
                            collected: safeShippingCollected.toLocaleString('en-US', {
                              maximumFractionDigits: 2,
                            }),
                            merchant: merchantShippingRemainder.toLocaleString('en-US', {
                              maximumFractionDigits: 2,
                            }),
                            currency: curr,
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Option 2: Full Shipping Fee on Merchant */}
                <button
                  type="button"
                  role="radio"
                  aria-checked={returnShippingPayer === 'merchant'}
                  onClick={() => {
                    setReturnShippingPayer('merchant');
                    setValidationError(null);
                  }}
                  className={`w-full flex items-start justify-between gap-3 p-3.5 rounded-2xl border text-start transition-all cursor-pointer ${
                    returnShippingPayer === 'merchant'
                      ? 'bg-secondary/12 border-secondary/60 shadow-sm'
                      : 'bg-surface-container-high border-outline-variant/30 hover:border-outline-variant/60'
                  }`}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <span className="text-xs sm:text-sm font-bold text-on-surface block">
                      {t(lang, 'returnShippingMerchantTitle')}
                    </span>
                    <span className="text-[11px] sm:text-xs text-on-surface-variant leading-relaxed block">
                      {t(lang, 'returnShippingMerchantDesc')}
                    </span>
                  </div>
                  <span
                    className={`mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                      returnShippingPayer === 'merchant'
                        ? 'bg-secondary'
                        : 'bg-surface-container-highest'
                    }`}
                  >
                    {returnShippingPayer === 'merchant' && (
                      <span className="w-1.5 h-1.5 rounded-full bg-on-primary" />
                    )}
                  </span>
                </button>

                {/* Option 3: No Shipping Fee (Free Return) */}
                <button
                  type="button"
                  role="radio"
                  aria-checked={returnShippingPayer === 'none'}
                  onClick={() => {
                    setReturnShippingPayer('none');
                    setValidationError(null);
                  }}
                  className={`w-full flex items-start justify-between gap-3 p-3.5 rounded-2xl border text-start transition-all cursor-pointer ${
                    returnShippingPayer === 'none'
                      ? 'bg-tertiary/12 border-tertiary/60 shadow-sm'
                      : 'bg-surface-container-high border-outline-variant/30 hover:border-outline-variant/60'
                  }`}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <span className="text-xs sm:text-sm font-bold text-on-surface block">
                      {t(lang, 'returnShippingNoneTitle')}
                    </span>
                    <span className="text-[11px] sm:text-xs text-on-surface-variant leading-relaxed block">
                      {t(lang, 'returnShippingNoneDesc')}
                    </span>
                  </div>
                  <span
                    className={`mt-0.5 w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                      returnShippingPayer === 'none'
                        ? 'bg-tertiary'
                        : 'bg-surface-container-highest'
                    }`}
                  >
                    {returnShippingPayer === 'none' && (
                      <span className="w-1.5 h-1.5 rounded-full bg-on-primary" />
                    )}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Reason Selector & Date (Partial Delivery / Full Return / Postponed) */}
          {outcome !== 'delivered' && (
            <div className="bg-surface-container p-4 rounded-2xl border border-outline-variant/25 space-y-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-on-surface-variant">
                  {outcome === 'postponed'
                    ? t(lang, 'postponeReasonLabel')
                    : outcome === 'partial_return'
                      ? t(lang, 'partialReasonLabel')
                      : t(lang, 'returnReasonLabel')}
                </label>
                <div className="relative">
                  <select
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="w-full appearance-none bg-surface-container-high border border-outline-variant/35 rounded-xl px-3.5 py-3 text-sm text-on-surface font-medium focus:outline-none focus:border-primary pe-10"
                  >
                    {outcome === 'partial_return' && (
                      <option value="">{t(lang, 'optionalNoReason')}</option>
                    )}
                    {reasonsList.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-4 h-4 text-on-surface-variant pointer-events-none absolute top-1/2 -translate-y-1/2 ltr:right-3 rtl:left-3" />
                </div>
              </div>

              {outcome === 'postponed' && (
                <div className="flex flex-col gap-1.5">
                  <label className="text-xs font-semibold text-on-surface-variant">
                    {t(lang, 'postponeDateLabel')}
                  </label>
                  <input
                    type="date"
                    value={postponeDate}
                    onChange={(e) => setPostponeDate(e.target.value)}
                    className="w-full bg-surface-container-high border border-outline-variant/35 rounded-xl px-3.5 py-2.5 text-sm text-on-surface focus:outline-none focus:border-primary"
                  />
                </div>
              )}

              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t(lang, 'notesPlaceholder')}
                className="w-full bg-surface-container-high border border-outline-variant/35 rounded-xl px-3.5 py-2.5 text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary resize-none"
              />
            </div>
          )}

          {/* Proof Photo Capture Row */}
          <div className="flex items-center justify-between gap-3 bg-surface-container p-3.5 rounded-2xl border border-outline-variant/25">
            <div className="flex items-center gap-3 min-w-0">
              {proofPreview ? (
                <img
                  src={proofPreview}
                  alt="Proof attachment"
                  className="w-11 h-11 rounded-xl object-cover border border-primary/40 shrink-0"
                />
              ) : (
                <div className="w-10 h-10 rounded-xl bg-surface-container-high flex items-center justify-center text-primary shrink-0">
                  <Camera className="w-5 h-5" />
                </div>
              )}
              <div className="flex flex-col min-w-0">
                <span className="text-xs sm:text-sm font-semibold text-on-surface truncate">
                  {proofPreview ? t(lang, 'photoAttached') : t(lang, 'attachProofTitle')}
                </span>
                <span className="text-[11px] text-on-surface-variant truncate">
                  {proofName || t(lang, 'attachProofSub')}
                </span>
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handleFileChange}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-4 min-h-[40px] rounded-full bg-surface-container-high hover:bg-surface-container-highest text-primary text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
            >
              <Camera className="w-4 h-4" />
              <span>{t(lang, 'capturePhoto')}</span>
            </button>
          </div>
        </div>

        {/* Sticky Footer CTA */}
        <div className="p-4 pb-safe bg-surface-container-high border-t border-outline-variant/25 shrink-0 space-y-2.5">
          {validationError && (
            <div className="px-3.5 py-2.5 rounded-xl bg-error-container/30 border border-error/40 text-error text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{validationError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={isBusy || isFullReturnSubmitDisabled}
            onClick={handleSubmit}
            className="w-full min-h-[54px] rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary font-display text-base font-bold shadow-[0_8px_24px_-4px_rgba(16,185,129,0.35)] flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
          >
            {isBusy ? (
              <Loader2 className="w-5 h-5 animate-spin shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 shrink-0" />
            )}
            <span>
              {isBusy
                ? t(lang, 'saving')
                : t(lang, 'confirmSaveOutcome', { label: activeOutcomeLabel })}
            </span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="w-full py-2.5 rounded-xl bg-transparent hover:bg-surface-container text-on-surface-variant hover:text-on-surface text-xs font-semibold text-center transition-colors cursor-pointer"
          >
            {t(lang, 'cancelReturnDetails')}
          </button>
        </div>
      </aside>
    </div>
  );
};
