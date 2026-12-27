import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  ShieldAlert,
  Store,
  UserPlus,
  X,
} from 'lucide-react';
import {
  Language,
  RescueTransferLogItem,
  SosReason,
} from '../types/courier';

export type SosHandoffActionMode = 'confirm_rescue' | 'create_rescue' | 'return_merchant';

export interface SosHandoffSubmitPayload {
  action: SosHandoffActionMode;
  shipmentId?: string;
  batchId?: string;
  toCourierId?: string;
  otpCode?: string;
  reason?: string;
}

interface EmergencyOtpModalProps {
  open: boolean;
  lang: Language;
  rescueLogs: RescueTransferLogItem[];
  sosSubmitting: boolean;
  otpSubmitting: boolean;
  onClose: () => void;
  onSendSos: (payload: {
    reason: SosReason;
    message: string;
    shipmentId?: string;
    batchId?: string;
  }) => Promise<boolean>;
  onSubmitHandoff: (payload: SosHandoffSubmitPayload) => Promise<boolean>;
}

const SOS_REASONS: Array<{ id: SosReason; ar: string; en: string }> = [
  { id: 'vehicle_breakdown', ar: 'عطل مركبة', en: 'Vehicle Breakdown' },
  { id: 'accident', ar: 'حادث', en: 'Accident' },
  { id: 'medical', ar: 'حالة صحية', en: 'Medical Emergency' },
  { id: 'other', ar: 'أخرى', en: 'Other' },
];

export const EmergencyOtpModal: React.FC<EmergencyOtpModalProps> = ({
  open,
  lang,
  rescueLogs,
  sosSubmitting,
  otpSubmitting,
  onClose,
  onSendSos,
  onSubmitHandoff,
}) => {
  const [section, setSection] = useState<'sos' | 'handoff'>('sos');
  const [sosReason, setSosReason] = useState<SosReason>('vehicle_breakdown');
  const [sosMessage, setSosMessage] = useState('');
  const [sosShipmentId, setSosShipmentId] = useState('');
  const [sosBatchId, setSosBatchId] = useState('');
  const [confirmSosStep, setConfirmSosStep] = useState(false);

  const [handoffAction, setHandoffAction] = useState<SosHandoffActionMode>('confirm_rescue');
  const [shipmentId, setShipmentId] = useState('');
  const [toCourierId, setToCourierId] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [reasonText, setReasonText] = useState('');

  useEffect(() => {
    if (open) {
      setConfirmSosStep(false);
    }
  }, [open]);

  if (!open) return null;

  const handleSosConfirm = async () => {
    const ok = await onSendSos({
      reason: sosReason,
      message: sosMessage.trim(),
      shipmentId: sosShipmentId.trim() || undefined,
      batchId: sosBatchId.trim() || undefined,
    });
    if (ok) {
      setSosMessage('');
      setSosShipmentId('');
      setSosBatchId('');
      setConfirmSosStep(false);
      onClose();
    }
  };

  const canSubmitHandoff =
    handoffAction === 'confirm_rescue'
      ? otpCode.replace(/\D/g, '').length === 4
      : handoffAction === 'create_rescue'
        ? Boolean(toCourierId.trim() && reasonText.trim())
        : Boolean(reasonText.trim());

  const handleHandoffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmitHandoff) return;
    const cleanOtp = otpCode.replace(/\D/g, '').slice(0, 4);
    const ok = await onSubmitHandoff({
      action: handoffAction,
      shipmentId: shipmentId.trim() || undefined,
      toCourierId: handoffAction === 'create_rescue' ? toCourierId.trim() : undefined,
      otpCode: handoffAction === 'confirm_rescue' ? cleanOtp : undefined,
      reason: reasonText.trim() || undefined,
    });
    if (ok) {
      setShipmentId('');
      setToCourierId('');
      setOtpCode('');
      setReasonText('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[88dvh] flex flex-col rounded-3xl bg-surface-container-low border border-outline-variant/45 shadow-2xl overflow-hidden animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-4 border-b border-outline-variant/25 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-tertiary" />
            <h2 className="text-base font-extrabold text-on-surface">
              {lang === 'ar' ? 'طوارئ / إنقاذ ومرتجع' : 'SOS & Handoff'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
            className="w-9 h-9 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant cursor-pointer"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="grid grid-cols-2 gap-1.5 p-3 pb-0 shrink-0">
          <button
            type="button"
            onClick={() => setSection('sos')}
            className={`min-h-[42px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border cursor-pointer ${
              section === 'sos'
                ? 'bg-tertiary/15 text-tertiary border-tertiary/40'
                : 'bg-surface-container text-on-surface-variant border-outline-variant/25'
            }`}
          >
            <AlertTriangle className="w-4 h-4" />
            <span>{lang === 'ar' ? 'طوارئ SOS' : 'Emergency SOS'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSection('handoff')}
            className={`min-h-[42px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border cursor-pointer ${
              section === 'handoff'
                ? 'bg-primary/15 text-primary border-primary/40'
                : 'bg-surface-container text-on-surface-variant border-outline-variant/25'
            }`}
          >
            <KeyRound className="w-4 h-4" />
            <span>{lang === 'ar' ? 'إنقاذ / مرتجع OTP' : 'Rescue / Return'}</span>
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-4 space-y-4">
          {section === 'sos' ? (
            <div className="space-y-3">
              <p className="text-xs text-on-surface-variant leading-relaxed">
                {lang === 'ar'
                  ? 'يتم إرسال إحداثيات GPS الحالية فوراً للإدارة عبر غرفة العمليات لطلب المساعدة أو إنقاذ الطلبات.'
                  : 'Your live GPS coordinates are sent immediately to operations for urgent assistance.'}
              </p>

              <div className="grid grid-cols-2 gap-2">
                {SOS_REASONS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSosReason(r.id)}
                    className={`min-h-[44px] px-3 rounded-xl border text-xs font-extrabold cursor-pointer ${
                      sosReason === r.id
                        ? 'bg-tertiary/15 text-tertiary border-tertiary/45'
                        : 'bg-surface-container text-on-surface border-outline-variant/30'
                    }`}
                  >
                    {lang === 'ar' ? r.ar : r.en}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={sosShipmentId}
                  onChange={(e) => setSosShipmentId(e.target.value)}
                  placeholder={lang === 'ar' ? 'رقم الشحنة (اختياري)' : 'Shipment ID (opt)'}
                  className="h-10 rounded-xl bg-surface-container border border-outline-variant/30 px-3 text-xs text-on-surface focus:outline-none focus:border-tertiary"
                  dir="ltr"
                />
                <input
                  type="text"
                  value={sosBatchId}
                  onChange={(e) => setSosBatchId(e.target.value)}
                  placeholder={lang === 'ar' ? 'رقم الدفعة (اختياري)' : 'Batch ID (opt)'}
                  className="h-10 rounded-xl bg-surface-container border border-outline-variant/30 px-3 text-xs text-on-surface focus:outline-none focus:border-tertiary"
                  dir="ltr"
                />
              </div>

              <textarea
                rows={2}
                value={sosMessage}
                onChange={(e) => setSosMessage(e.target.value)}
                placeholder={
                  lang === 'ar' ? 'رسالة أو وصف مختصر للحالة (اختياري)...' : 'Message / details (optional)...'
                }
                className="w-full rounded-xl bg-surface-container border border-outline-variant/35 px-3 py-2.5 text-sm text-on-surface focus:outline-none focus:border-tertiary resize-none"
              />

              {!confirmSosStep ? (
                <button
                  type="button"
                  onClick={() => setConfirmSosStep(true)}
                  className="w-full min-h-[52px] rounded-2xl bg-tertiary text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg shadow-tertiary/25 cursor-pointer"
                >
                  <AlertTriangle className="w-5 h-5" />
                  <span>{lang === 'ar' ? 'إرسال بلاغ طوارئ SOS' : 'Send SOS Alert'}</span>
                </button>
              ) : (
                <div className="rounded-2xl bg-tertiary/12 border border-tertiary/40 p-3.5 space-y-2.5">
                  <p className="text-xs font-extrabold text-tertiary text-center">
                    {lang === 'ar'
                      ? 'تأكيد إرسال بلاغ طوارئ فوري مع موقعك الحالي للإدارة؟'
                      : 'Confirm sending immediate SOS alert with live GPS?'}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={sosSubmitting}
                      onClick={handleSosConfirm}
                      className="min-h-[46px] rounded-xl bg-tertiary text-white text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {sosSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                      <span>{lang === 'ar' ? 'نعم، أرسل الآن' : 'Yes, Send SOS'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={sosSubmitting}
                      onClick={() => setConfirmSosStep(false)}
                      className="min-h-[46px] rounded-xl bg-surface-container-high text-on-surface text-xs font-bold cursor-pointer"
                    >
                      {lang === 'ar' ? 'إلغاء' : 'Cancel'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <form onSubmit={handleHandoffSubmit} className="space-y-3">
                {/* 3 Live Actions for sos_handoff.php */}
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setHandoffAction('confirm_rescue')}
                    className={`min-h-[44px] px-1.5 rounded-xl border text-[11px] font-extrabold flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                      handoffAction === 'confirm_rescue'
                        ? 'bg-primary/15 text-primary border-primary/40'
                        : 'bg-surface-container text-on-surface-variant border-outline-variant/30'
                    }`}
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'تأكيد OTP' : 'Confirm OTP'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setHandoffAction('create_rescue')}
                    className={`min-h-[44px] px-1.5 rounded-xl border text-[11px] font-extrabold flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                      handoffAction === 'create_rescue'
                        ? 'bg-sky-500/15 text-sky-400 border-sky-500/40'
                        : 'bg-surface-container text-on-surface-variant border-outline-variant/30'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'طلب إنقاذ' : 'New Rescue'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setHandoffAction('return_merchant')}
                    className={`min-h-[44px] px-1.5 rounded-xl border text-[11px] font-extrabold flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                      handoffAction === 'return_merchant'
                        ? 'bg-secondary/15 text-secondary border-secondary/40'
                        : 'bg-surface-container text-on-surface-variant border-outline-variant/30'
                    }`}
                  >
                    <Store className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'مرتجع تاجر' : 'Return'}</span>
                  </button>
                </div>

                <input
                  type="text"
                  value={shipmentId}
                  onChange={(e) => setShipmentId(e.target.value)}
                  placeholder={lang === 'ar' ? 'رقم الشحنة / الطلب (اختياري)' : 'Shipment ID (optional)'}
                  className="w-full h-11 rounded-xl bg-surface-container border border-outline-variant/35 px-3 text-sm text-on-surface focus:outline-none focus:border-primary"
                  dir="ltr"
                />

                {handoffAction === 'confirm_rescue' && (
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder={lang === 'ar' ? 'كود OTP (4 أرقام)' : '4-digit OTP code'}
                    className="w-full h-13 rounded-xl bg-surface-container border border-primary/40 px-3 text-center font-telemetry text-2xl font-extrabold tracking-[0.5em] text-primary focus:outline-none focus:border-primary"
                    dir="ltr"
                    required
                  />
                )}

                {handoffAction === 'create_rescue' && (
                  <input
                    type="text"
                    value={toCourierId}
                    onChange={(e) => setToCourierId(e.target.value)}
                    placeholder={lang === 'ar' ? 'معرّف المندوب المستلم (to_courier_id)' : 'Target Courier ID'}
                    className="w-full h-11 rounded-xl bg-surface-container border border-sky-500/40 px-3 text-sm text-on-surface focus:outline-none focus:border-sky-400"
                    dir="ltr"
                    required
                  />
                )}

                {(handoffAction === 'create_rescue' || handoffAction === 'return_merchant') && (
                  <textarea
                    rows={2}
                    value={reasonText}
                    onChange={(e) => setReasonText(e.target.value)}
                    placeholder={
                      handoffAction === 'return_merchant'
                        ? lang === 'ar'
                          ? 'سبب الإرجاع للتاجر...'
                          : 'Merchant return reason...'
                        : lang === 'ar'
                          ? 'سبب طلب الإنقاذ / النقل لمندوب آخر...'
                          : 'Rescue transfer reason...'
                    }
                    className="w-full rounded-xl bg-surface-container border border-outline-variant/35 px-3 py-2 text-sm text-on-surface focus:outline-none focus:border-primary resize-none"
                    required
                  />
                )}

                <button
                  type="submit"
                  disabled={otpSubmitting || !canSubmitHandoff}
                  className="w-full min-h-[48px] rounded-2xl bg-primary text-on-primary text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {otpSubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : handoffAction === 'create_rescue' ? (
                    <ArrowLeftRight className="w-4 h-4" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>
                    {handoffAction === 'confirm_rescue'
                      ? lang === 'ar'
                        ? 'تأكيد الإنقاذ بكود OTP'
                        : 'Confirm Rescue OTP'
                      : handoffAction === 'create_rescue'
                        ? lang === 'ar'
                          ? 'إنشاء طلب نقل لمندوب آخر'
                          : 'Create Rescue Transfer'
                        : lang === 'ar'
                          ? 'تأكيد إرجاع الطلب للتاجر'
                          : 'Submit Merchant Return'}
                  </span>
                </button>
              </form>

              {/* Session Activity Log (graceful empty state if no GET endpoint) */}
              <div className="space-y-2 pt-2 border-t border-outline-variant/25">
                <p className="text-xs font-extrabold text-on-surface">
                  {lang === 'ar' ? 'سجل العمليات' : 'Operation Log'}
                </p>
                {rescueLogs.length === 0 ? (
                  <p className="text-[11px] text-on-surface-variant text-center py-3">
                    {lang === 'ar'
                      ? 'لا توجد عمليات مسجلة في هذه الجلسة حتى الآن.'
                      : 'No operations logged in this session yet.'}
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {rescueLogs.map((log) => (
                      <div
                        key={log.id}
                        className="rounded-xl bg-surface-container border border-outline-variant/25 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-on-surface truncate">
                            {log.type === 'merchant_return'
                              ? lang === 'ar'
                                ? 'إرجاع للتاجر'
                                : 'Merchant Return'
                              : lang === 'ar'
                                ? 'نقل إنقاذ'
                                : 'Rescue Transfer'}{' '}
                            {log.trackingNumber && (
                              <span className="font-telemetry" dir="ltr">
                                #{log.trackingNumber}
                              </span>
                            )}
                          </p>
                          {log.notes && (
                            <p className="text-[10px] text-on-surface-variant truncate">{log.notes}</p>
                          )}
                        </div>
                        <span className="px-2 py-0.5 rounded-lg bg-primary/12 text-primary text-[10px] font-bold shrink-0">
                          {log.statusLabel || log.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
