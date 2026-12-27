import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  ShieldAlert,
  Store,
  X,
} from 'lucide-react';
import {
  Language,
  OtpOperationType,
  RescueTransferLogItem,
  SosReason,
} from '../types/courier';

interface EmergencyOtpModalProps {
  open: boolean;
  lang: Language;
  rescueLogs: RescueTransferLogItem[];
  rescueUnavailable?: boolean;
  logsLoading: boolean;
  sosSubmitting: boolean;
  otpSubmitting: boolean;
  onClose: () => void;
  onSendSos: (payload: { reason: SosReason; note: string }) => Promise<boolean>;
  onSubmitOtp: (payload: {
    type: OtpOperationType;
    trackingNumber: string;
    otp: string;
    notes: string;
  }) => Promise<boolean>;
  onRefreshLogs: () => void;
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
  rescueUnavailable = false,
  logsLoading,
  sosSubmitting,
  otpSubmitting,
  onClose,
  onSendSos,
  onSubmitOtp,
  onRefreshLogs,
}) => {
  const [section, setSection] = useState<'sos' | 'otp'>('sos');
  const [sosReason, setSosReason] = useState<SosReason>('vehicle_breakdown');
  const [sosNote, setSosNote] = useState('');
  const [confirmSosStep, setConfirmSosStep] = useState(false);

  const [otpType, setOtpType] = useState<OtpOperationType>('rescue_transfer');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpNotes, setOtpNotes] = useState('');

  useEffect(() => {
    if (open) {
      setConfirmSosStep(false);
      onRefreshLogs();
    }
  }, [open, onRefreshLogs]);

  if (!open) return null;

  const handleSosConfirm = async () => {
    const ok = await onSendSos({ reason: sosReason, note: sosNote.trim() });
    if (ok) {
      setSosNote('');
      setConfirmSosStep(false);
      onClose();
    }
  };

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanOtp = otpCode.replace(/\D/g, '').slice(0, 4);
    if (cleanOtp.length !== 4 || !trackingNumber.trim()) return;
    const ok = await onSubmitOtp({
      type: otpType,
      trackingNumber: trackingNumber.trim(),
      otp: cleanOtp,
      notes: otpNotes.trim(),
    });
    if (ok) {
      setTrackingNumber('');
      setOtpCode('');
      setOtpNotes('');
      onRefreshLogs();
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
              {lang === 'ar' ? 'طوارئ / نقل ومرتجع OTP' : 'SOS & OTP Handoff'}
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

        {/* Mode Switcher */}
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
            onClick={() => setSection('otp')}
            className={`min-h-[42px] rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 border cursor-pointer ${
              section === 'otp'
                ? 'bg-primary/15 text-primary border-primary/40'
                : 'bg-surface-container text-on-surface-variant border-outline-variant/25'
            }`}
          >
            <KeyRound className="w-4 h-4" />
            <span>{lang === 'ar' ? 'نقل / مرتجع OTP' : 'OTP Transfer'}</span>
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-4 space-y-4">
          {section === 'sos' ? (
            <div className="space-y-3.5">
              <p className="text-xs text-on-surface-variant leading-relaxed">
                {lang === 'ar'
                  ? 'يتم إرسال إحداثيات GPS الحالية فوراً لغرفة العمليات والإدارة لطلب المساعدة أو إنقاذ الطلبات.'
                  : 'Your live GPS coordinates will be sent immediately to operations for urgent assistance.'}
              </p>

              <div className="grid grid-cols-2 gap-2">
                {SOS_REASONS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSosReason(r.id)}
                    className={`min-h-[46px] px-3 rounded-xl border text-xs font-extrabold cursor-pointer ${
                      sosReason === r.id
                        ? 'bg-tertiary/15 text-tertiary border-tertiary/45'
                        : 'bg-surface-container text-on-surface border-outline-variant/30'
                    }`}
                  >
                    {lang === 'ar' ? r.ar : r.en}
                  </button>
                ))}
              </div>

              <textarea
                rows={2}
                value={sosNote}
                onChange={(e) => setSosNote(e.target.value)}
                placeholder={
                  lang === 'ar' ? 'ملاحظة قصيرة للإدارة (اختياري)...' : 'Short note (optional)...'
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
                      : 'Confirm sending immediate SOS alert with your live GPS?'}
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
              {rescueUnavailable && (
                <div className="rounded-xl bg-secondary/10 border border-secondary/30 p-3 text-xs text-secondary font-semibold">
                  {lang === 'ar'
                    ? 'سجل عمليات الإنقاذ والنقل قيد التفعيل على الخادم حالياً.'
                    : 'Rescue transfers endpoint is not yet active on the server.'}
                </div>
              )}

              <form onSubmit={handleOtpSubmit} className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setOtpType('rescue_transfer')}
                    className={`min-h-[44px] px-2 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
                      otpType === 'rescue_transfer'
                        ? 'bg-primary/15 text-primary border-primary/40'
                        : 'bg-surface-container text-on-surface-variant border-outline-variant/30'
                    }`}
                  >
                    <ArrowLeftRight className="w-4 h-4" />
                    <span>{lang === 'ar' ? 'نقل لمندوب' : 'Rescue Transfer'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOtpType('merchant_return')}
                    className={`min-h-[44px] px-2 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer ${
                      otpType === 'merchant_return'
                        ? 'bg-secondary/15 text-secondary border-secondary/40'
                        : 'bg-surface-container text-on-surface-variant border-outline-variant/30'
                    }`}
                  >
                    <Store className="w-4 h-4" />
                    <span>{lang === 'ar' ? 'إرجاع للتاجر' : 'Merchant Return'}</span>
                  </button>
                </div>

                <input
                  type="text"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                  placeholder={lang === 'ar' ? 'رقم الأوردر / البوليصة' : 'Order / Tracking Number'}
                  className="w-full h-11 rounded-xl bg-surface-container border border-outline-variant/35 px-3 text-sm text-on-surface focus:outline-none focus:border-primary"
                  dir="ltr"
                  required
                />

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

                <input
                  type="text"
                  value={otpNotes}
                  onChange={(e) => setOtpNotes(e.target.value)}
                  placeholder={lang === 'ar' ? 'ملاحظة (اختياري)' : 'Notes (optional)'}
                  className="w-full h-10 rounded-xl bg-surface-container border border-outline-variant/30 px-3 text-xs text-on-surface focus:outline-none focus:border-primary"
                />

                <button
                  type="submit"
                  disabled={otpSubmitting || otpCode.length !== 4 || !trackingNumber.trim()}
                  className="w-full min-h-[48px] rounded-2xl bg-primary text-on-primary text-sm font-extrabold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {otpSubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>{lang === 'ar' ? 'تأكيد العملية بكود OTP' : 'Verify with OTP'}</span>
                </button>
              </form>

              {/* Recent Rescue/Return Log */}
              <div className="space-y-2 pt-2 border-t border-outline-variant/25">
                <p className="text-xs font-extrabold text-on-surface">
                  {lang === 'ar' ? 'سجل العمليات' : 'Operation Log'}
                </p>
                {logsLoading ? (
                  <div className="h-12 rounded-xl bg-surface-container animate-pulse" />
                ) : rescueLogs.length === 0 ? (
                  <p className="text-[11px] text-on-surface-variant text-center py-3">
                    {lang === 'ar' ? 'لا توجد عمليات نقل أو مرتجع مسجلة.' : 'No rescue/return logs yet.'}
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
                            <span className="font-telemetry" dir="ltr">
                              #{log.trackingNumber}
                            </span>
                          </p>
                          {log.counterpartName && (
                            <p className="text-[10px] text-on-surface-variant truncate">
                              {log.counterpartName}
                            </p>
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
