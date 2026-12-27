import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Coffee,
  Loader2,
  Package,
  Play,
  RefreshCw,
  Square,
} from 'lucide-react';
import { Language, ShiftsStateSummary, ShiftTemplate } from '../types/courier';
import { formatMoney } from '../utils/formatMoney';

interface ShiftsScreenProps {
  shifts: ShiftsStateSummary;
  currencySymbol: string;
  lang: Language;
  loading: boolean;
  acting: boolean;
  bookingKey: string | null;
  onRefresh: () => void;
  onBookShift: (template: ShiftTemplate, mode: 'day' | 'week', dateIso: string) => void;
  onShiftAction: (action: 'cancel' | 'start' | 'break' | 'end_break' | 'finish', shiftId?: string) => void;
}

function getNext7Days(): Array<{ iso: string; labelAr: string; labelEn: string }> {
  const days: Array<{ iso: string; labelAr: string; labelEn: string }> = [];
  const base = new Date();
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    const iso = d.toISOString().slice(0, 10);
    const labelAr =
      i === 0
        ? 'اليوم'
        : i === 1
          ? 'غداً'
          : d.toLocaleDateString('ar-EG', { weekday: 'short', day: 'numeric' });
    const labelEn =
      i === 0
        ? 'Today'
        : i === 1
          ? 'Tomorrow'
          : d.toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' });
    days.push({ iso, labelAr, labelEn });
  }
  return days;
}

function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const ShiftsScreen: React.FC<ShiftsScreenProps> = ({
  shifts,
  currencySymbol,
  lang,
  loading,
  acting,
  bookingKey,
  onRefresh,
  onBookShift,
  onShiftAction,
}) => {
  const days = useMemo(() => getNext7Days(), []);
  const [selectedDate, setSelectedDate] = useState<string>(days[0].iso);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const current = shifts.currentShift;
  const elapsedSeconds = useMemo(() => {
    if (!current || !current.startedAtMs) return 0;
    const endRef = current.endedAtMs || nowMs;
    const rawElapsed = Math.floor((endRef - current.startedAtMs) / 1000);
    const breakOffset = current.totalBreakSeconds || 0;
    const activeBreak =
      current.status === 'on_break' && current.breakStartedAtMs
        ? Math.floor((nowMs - current.breakStartedAtMs) / 1000)
        : 0;
    return Math.max(0, rawElapsed - breakOffset - activeBreak);
  }, [current, nowMs]);

  const isShiftActive = current?.status === 'active';
  const isOnBreak = current?.status === 'on_break';

  return (
    <div className="max-w-2xl mx-auto px-4 pt-4 pb-28 space-y-4">
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-extrabold text-on-surface truncate">
              {lang === 'ar' ? 'الشفتات والحضور' : 'Shifts & Attendance'}
            </h2>
            <p className="text-[11px] text-on-surface-variant truncate">
              {lang === 'ar' ? 'حجز الورديات وبدء/إنهاء الشفت' : 'Book and manage your shifts'}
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

      {/* Graceful notice if endpoint not deployed yet */}
      {shifts.unavailable && (
        <div className="rounded-2xl bg-secondary/10 border border-secondary/30 p-3.5 flex items-start gap-2.5 text-xs text-secondary font-semibold leading-relaxed">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {lang === 'ar'
              ? 'خدمة إدارة وحجز الشفتات قيد التفعيل على الخادم حالياً. يمكنك الاستمرار في استقبال وتنفيذ الطلبات بشكل طبيعي.'
              : 'Shift scheduling endpoint is not yet active on the server. You can continue handling orders normally.'}
          </span>
        </div>
      )}

      {/* Current Shift Cockpit Card */}
      <section className="rounded-3xl bg-surface-container-low border border-outline-variant/40 p-4 space-y-4 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-bold text-on-surface-variant">
              {lang === 'ar' ? 'حالة الشفت الحالي' : 'Current Shift Status'}
            </p>
            <h3 className="text-base font-extrabold text-on-surface mt-0.5">
              {current?.name || (lang === 'ar' ? 'لا يوجد شفت نشط' : 'No active shift')}
            </h3>
            {current && (
              <p className="text-[11px] text-on-surface-variant font-telemetry mt-0.5" dir="ltr">
                {current.shiftDate} • {current.startTime} - {current.endTime}
              </p>
            )}
          </div>

          <span
            className={`px-3 py-1 rounded-full text-xs font-extrabold border shrink-0 ${
              isShiftActive
                ? 'bg-primary/15 text-primary border-primary/35'
                : isOnBreak
                  ? 'bg-secondary/15 text-secondary border-secondary/35'
                  : 'bg-surface-container-high text-on-surface-variant border-outline-variant/40'
            }`}
          >
            {isShiftActive
              ? lang === 'ar'
                ? 'نشط الآن'
                : 'Active'
              : isOnBreak
                ? lang === 'ar'
                  ? 'في استراحة'
                  : 'On Break'
                : lang === 'ar'
                  ? 'متوقف'
                  : 'Off Shift'}
          </span>
        </div>

        {/* Live Shift Timer & Today Summary */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-2xl bg-surface-container border border-outline-variant/30 p-3 text-center">
            <p className="text-[10px] font-bold text-on-surface-variant">
              {lang === 'ar' ? 'مدة الشفت' : 'Duration'}
            </p>
            <p className="font-telemetry text-xl font-extrabold text-primary tabular-nums mt-0.5" dir="ltr">
              {formatDuration(elapsedSeconds)}
            </p>
          </div>
          <div className="rounded-2xl bg-surface-container border border-outline-variant/30 p-3 text-center">
            <p className="text-[10px] font-bold text-on-surface-variant">
              {lang === 'ar' ? 'طلبات اليوم' : 'Today Orders'}
            </p>
            <p className="font-telemetry text-xl font-extrabold text-on-surface tabular-nums mt-0.5 flex items-center justify-center gap-1.5">
              <Package className="w-4 h-4 text-primary" />
              <span>
                {shifts.todayDeliveredCount} / {shifts.todayOrdersCount || shifts.todayDeliveredCount}
              </span>
            </p>
          </div>
        </div>

        {/* Action Buttons: Start | Break | End Break | Finish */}
        <div className="grid grid-cols-2 gap-2.5">
          {!isShiftActive && !isOnBreak ? (
            <button
              type="button"
              disabled={acting}
              onClick={() => onShiftAction('start', current?.id)}
              className="col-span-2 min-h-[52px] rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 cursor-pointer disabled:opacity-60"
            >
              {acting ? <Loader2 className="w-5 h-5 animate-spin" /> : <Play className="w-5 h-5" />}
              <span>{lang === 'ar' ? 'ابدأ الشفت' : 'Start Shift'}</span>
            </button>
          ) : (
            <>
              {isShiftActive ? (
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => onShiftAction('break', current?.id)}
                  className="min-h-[48px] rounded-2xl bg-secondary/15 hover:bg-secondary/25 text-secondary border border-secondary/35 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {acting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Coffee className="w-4 h-4" />}
                  <span>{lang === 'ar' ? 'استراحة' : 'Break'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => onShiftAction('end_break', current?.id)}
                  className="min-h-[48px] rounded-2xl bg-primary/15 hover:bg-primary/25 text-primary border border-primary/35 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {acting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                  <span>{lang === 'ar' ? 'عودة من الاستراحة' : 'Resume Shift'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={acting}
                onClick={() => onShiftAction('finish', current?.id)}
                className="min-h-[48px] rounded-2xl bg-tertiary/14 hover:bg-tertiary/22 text-tertiary border border-tertiary/35 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {acting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Square className="w-4 h-4" />}
                <span>{lang === 'ar' ? 'إنهاء الشفت' : 'End Shift'}</span>
              </button>
            </>
          )}
        </div>
      </section>

      {/* Date Selector Strip for Booking */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-extrabold text-on-surface">
          <Calendar className="w-4 h-4 text-primary" />
          <span>{lang === 'ar' ? 'احجز شفت (يوم بيوم أو الأسبوع كامل)' : 'Book Shift Templates'}</span>
        </div>

        <div className="flex gap-2 overflow-x-auto pb-1">
          {days.map((day) => {
            const active = selectedDate === day.iso;
            return (
              <button
                key={day.iso}
                type="button"
                onClick={() => setSelectedDate(day.iso)}
                className={`shrink-0 px-3 py-2 rounded-xl border text-xs font-bold transition cursor-pointer ${
                  active
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface-container-low text-on-surface border-outline-variant/35'
                }`}
              >
                {lang === 'ar' ? day.labelAr : day.labelEn}
              </button>
            );
          })}
        </div>

        {/* Shift Templates */}
        {loading && shifts.templates.length === 0 ? (
          <div className="space-y-2.5">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-24 rounded-2xl bg-surface-container-low border border-outline-variant/30 animate-pulse"
              />
            ))}
          </div>
        ) : shifts.templates.length === 0 ? (
          <div className="rounded-2xl bg-surface-container-low border border-dashed border-outline-variant/40 p-6 text-center text-xs text-on-surface-variant">
            {lang === 'ar'
              ? 'لا توجد قوالب شفتات متاحة للحجز حالياً.'
              : 'No shift templates available for booking yet.'}
          </div>
        ) : (
          <div className="space-y-2.5">
            {shifts.templates.map((tpl) => {
              const bookedItem = shifts.bookedShifts.find(
                (b) => b.templateId === tpl.id && b.shiftDate === selectedDate && b.status !== 'ended'
              );
              const isBookedForSelected = Boolean(bookedItem);
              const dayBusy = bookingKey === `${tpl.id}-day-${selectedDate}`;
              const weekBusy = bookingKey === `${tpl.id}-week-${selectedDate}`;

              return (
                <article
                  key={tpl.id}
                  className="rounded-2xl bg-surface-container-low border border-outline-variant/35 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-extrabold text-on-surface">{tpl.name}</h4>
                      <p className="text-xs text-on-surface-variant font-telemetry mt-0.5" dir="ltr">
                        {tpl.startTime} - {tpl.endTime}
                        {tpl.zoneName ? ` • ${tpl.zoneName}` : ''}
                      </p>
                    </div>
                    {tpl.hourlyBonus && tpl.hourlyBonus > 0 ? (
                      <span className="px-2.5 py-1 rounded-xl bg-primary/12 text-primary text-[11px] font-extrabold tabular-nums">
                        +{formatMoney(tpl.hourlyBonus)} {currencySymbol}
                      </span>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {bookedItem && bookedItem.status === 'not_started' ? (
                      <button
                        type="button"
                        disabled={acting || Boolean(bookingKey)}
                        onClick={() => onShiftAction('cancel', bookedItem.id)}
                        className="min-h-[42px] px-3 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 text-rose-500 border border-rose-500/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                      >
                        {acting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                        <span>{lang === 'ar' ? 'إلغاء الحجز' : 'Cancel Booking'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBookedForSelected || Boolean(bookingKey)}
                        onClick={() => onBookShift(tpl, 'day', selectedDate)}
                        className="min-h-[42px] px-3 rounded-xl bg-primary/15 hover:bg-primary/25 text-primary border border-primary/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                      >
                        {dayBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isBookedForSelected ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : null}
                        <span>
                          {isBookedForSelected
                            ? lang === 'ar'
                              ? 'محجوز لهذا اليوم'
                              : 'Booked'
                            : lang === 'ar'
                              ? 'احجز هذا اليوم'
                              : 'Book Day'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={Boolean(bookingKey)}
                      onClick={() => onBookShift(tpl, 'week', selectedDate)}
                      className="min-h-[42px] px-3 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/40 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                    >
                      {weekBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>{lang === 'ar' ? 'الأسبوع بالكامل' : 'Book Full Week'}</span>
                    </button>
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
