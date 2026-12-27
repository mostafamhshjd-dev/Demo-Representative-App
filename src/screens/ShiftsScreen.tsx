import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  Loader2,
  Package,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Square,
  XCircle,
} from 'lucide-react';
import {
  BookedShift,
  Language,
  ShiftsStateSummary,
  ShiftTemplate,
} from '../types/courier';
import { calculateShiftHours } from '../utils/deliveryAdapters';
import { formatMoney } from '../utils/formatMoney';

export interface CustomShiftBookingPayload {
  dates: string[];
  startTime: string;
  endTime: string;
  hoursPerDay: number;
}

interface ShiftsScreenProps {
  shifts: ShiftsStateSummary;
  currencySymbol: string;
  lang: Language;
  loading: boolean;
  acting: boolean;
  bookingKey: string | null;
  onRefresh: () => void;
  onBookShift: (template: ShiftTemplate, mode: 'day' | 'week', dateIso: string) => void;
  onBookCustomShift: (payload: CustomShiftBookingPayload) => Promise<boolean>;
  onShiftAction: (
    action: 'cancel' | 'start' | 'break' | 'end_break' | 'finish',
    shiftId?: string
  ) => void;
}

function getNext7Days(): Array<{
  iso: string;
  shortDayAr: string;
  shortDayEn: string;
  dayNum: string;
  labelAr: string;
  labelEn: string;
}> {
  const days: Array<{
    iso: string;
    shortDayAr: string;
    shortDayEn: string;
    dayNum: string;
    labelAr: string;
    labelEn: string;
  }> = [];
  const base = new Date();
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(base);
    d.setDate(base.getDate() + i);
    const iso = d.toISOString().slice(0, 10);
    const shortDayAr =
      i === 0 ? 'اليوم' : i === 1 ? 'غداً' : d.toLocaleDateString('ar-EG', { weekday: 'short' });
    const shortDayEn =
      i === 0 ? 'Today' : i === 1 ? 'Tmrw' : d.toLocaleDateString('en-US', { weekday: 'short' });
    const dayNum = String(d.getDate());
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
    days.push({ iso, shortDayAr, shortDayEn, dayNum, labelAr, labelEn });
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

function formatDayHeading(iso: string, lang: Language): string {
  const todayIso = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowIso = tomorrow.toISOString().slice(0, 10);
  if (iso === todayIso) return lang === 'ar' ? `اليوم (${iso})` : `Today (${iso})`;
  if (iso === tomorrowIso) return lang === 'ar' ? `غداً (${iso})` : `Tomorrow (${iso})`;
  const ms = Date.parse(`${iso}T12:00:00`);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
  });
}

function getShiftStatusMeta(shift: BookedShift, lang: Language) {
  if (shift.isCancelled) {
    return {
      label: lang === 'ar' ? 'ملغى' : 'Cancelled',
      className: 'bg-rose-500/12 text-rose-500 border-rose-500/30',
    };
  }
  if (shift.status === 'active') {
    return {
      label: lang === 'ar' ? 'نشط الآن' : 'Active',
      className: 'bg-primary/15 text-primary border-primary/35',
    };
  }
  if (shift.status === 'on_break') {
    return {
      label: lang === 'ar' ? 'في استراحة' : 'On Break',
      className: 'bg-secondary/15 text-secondary border-secondary/35',
    };
  }
  if (shift.status === 'ended') {
    return {
      label: lang === 'ar' ? 'منتهي' : 'Ended',
      className: 'bg-surface-container-high text-on-surface-variant border-outline-variant/40',
    };
  }
  return {
    label: lang === 'ar' ? 'محجوز' : 'Scheduled',
    className: 'bg-sky-500/12 text-sky-500 border-sky-500/30',
  };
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
  onBookCustomShift,
  onShiftAction,
}) => {
  const days = useMemo(() => getNext7Days(), []);
  const hasTemplates = shifts.templates.length > 0;

  const [bookingMode, setBookingMode] = useState<'templates' | 'custom'>(
    hasTemplates ? 'templates' : 'custom'
  );
  const [selectedDate, setSelectedDate] = useState<string>(days[0].iso);

  // Custom flexible shift booking state (always available)
  const [customDates, setCustomDates] = useState<string[]>([days[0].iso]);
  const [customStartTime, setCustomStartTime] = useState<string>('09:00');
  const [customEndTime, setCustomEndTime] = useState<string>('17:00');
  const [customError, setCustomError] = useState<string | null>(null);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  // Automatically switch to custom mode if templates are empty
  useEffect(() => {
    if (!hasTemplates && bookingMode === 'templates') {
      setBookingMode('custom');
    }
  }, [hasTemplates, bookingMode]);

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
  const canCancelCurrent = Boolean(
    current && current.id && current.status === 'not_started' && !current.isCancelled
  );

  // Auto-calculate hours for custom shift
  const customHoursPerDay = useMemo(
    () => calculateShiftHours(customStartTime, customEndTime),
    [customStartTime, customEndTime]
  );
  const customTotalHours = useMemo(
    () => Math.round(customHoursPerDay * customDates.length * 100) / 100,
    [customHoursPerDay, customDates.length]
  );
  const isCustomOvernight = useMemo(() => {
    const [sh, sm] = customStartTime.split(':').map(Number);
    const [eh, em] = customEndTime.split(':').map(Number);
    if ([sh, sm, eh, em].some((n) => !Number.isFinite(n))) return false;
    return eh * 60 + em < sh * 60 + sm;
  }, [customStartTime, customEndTime]);

  const toggleCustomDate = (iso: string) => {
    setCustomError(null);
    setCustomDates((prev) =>
      prev.includes(iso) ? prev.filter((d) => d !== iso) : [...prev, iso].sort()
    );
  };

  const handleSubmitCustom = async () => {
    if (customDates.length === 0) {
      setCustomError(
        lang === 'ar' ? 'اختر يوماً واحداً على الأقل من الأسبوع' : 'Select at least one day'
      );
      return;
    }
    if (customHoursPerDay <= 0) {
      setCustomError(
        lang === 'ar'
          ? 'وقت النهاية يجب أن يختلف عن وقت البداية'
          : 'End time must differ from start time'
      );
      return;
    }
    setCustomError(null);
    await onBookCustomShift({
      dates: customDates,
      startTime: customStartTime,
      endTime: customEndTime,
      hoursPerDay: customHoursPerDay,
    });
  };

  // Actual weekly schedule ordered by date + start time
  const weeklySchedule = useMemo(() => {
    return [...shifts.bookedShifts].sort((a, b) => {
      const dCmp = a.shiftDate.localeCompare(b.shiftDate);
      if (dCmp !== 0) return dCmp;
      return a.startTime.localeCompare(b.startTime);
    });
  }, [shifts.bookedShifts]);

  const weeklyTotals = useMemo(() => {
    let totalPlannedHours = 0;
    let activeOrDoneCount = 0;
    let scheduledCount = 0;
    for (const s of weeklySchedule) {
      if (s.isCancelled) continue;
      const h =
        typeof s.plannedHours === 'number' && s.plannedHours > 0
          ? s.plannedHours
          : calculateShiftHours(s.startTime, s.endTime);
      totalPlannedHours += h;
      if (s.status === 'active' || s.status === 'on_break' || s.status === 'ended') {
        activeOrDoneCount += 1;
      } else {
        scheduledCount += 1;
      }
    }
    return {
      totalPlannedHours: Math.round(totalPlannedHours * 100) / 100,
      activeOrDoneCount,
      scheduledCount,
      totalCount: activeOrDoneCount + scheduledCount,
    };
  }, [weeklySchedule]);

  const customBusy = bookingKey?.startsWith('custom-');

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
              {lang === 'ar'
                ? 'حجز شفتات المكتب أو تحديد ساعاتك بنفسك'
                : 'Book office shifts or set your own hours'}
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
                  : current?.isCancelled
                    ? 'bg-rose-500/12 text-rose-500 border-rose-500/30'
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
                : current?.isCancelled
                  ? lang === 'ar'
                    ? 'ملغى'
                    : 'Cancelled'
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
            <p
              className="font-telemetry text-xl font-extrabold text-primary tabular-nums mt-0.5"
              dir="ltr"
            >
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
                {shifts.todayDeliveredCount} /{' '}
                {shifts.todayOrdersCount || shifts.todayDeliveredCount}
              </span>
            </p>
          </div>
        </div>

        {/* Action Buttons: Start | Break | Resume | Finish | Cancel */}
        <div className="grid grid-cols-2 gap-2.5">
          {!isShiftActive && !isOnBreak ? (
            <>
              <button
                type="button"
                disabled={acting}
                onClick={() => onShiftAction('start', current?.id)}
                className={`${
                  canCancelCurrent ? '' : 'col-span-2'
                } min-h-[50px] rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 cursor-pointer disabled:opacity-60`}
              >
                {acting ? (
                  <Loader2 className="w-4.5 h-4.5 animate-spin" />
                ) : (
                  <Play className="w-4.5 h-4.5" />
                )}
                <span>{lang === 'ar' ? 'ابدأ الشفت' : 'Start Shift'}</span>
              </button>

              {canCancelCurrent && (
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => onShiftAction('cancel', current?.id)}
                  className="min-h-[50px] rounded-2xl bg-rose-500/12 hover:bg-rose-500/20 text-rose-500 border border-rose-500/35 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {acting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <XCircle className="w-4 h-4" />
                  )}
                  <span>{lang === 'ar' ? 'إلغاء' : 'Cancel'}</span>
                </button>
              )}
            </>
          ) : (
            <>
              {isShiftActive ? (
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => onShiftAction('break', current?.id)}
                  className="min-h-[48px] rounded-2xl bg-secondary/15 hover:bg-secondary/25 text-secondary border border-secondary/35 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {acting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Coffee className="w-4 h-4" />
                  )}
                  <span>{lang === 'ar' ? 'استراحة' : 'Break'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => onShiftAction('end_break', current?.id)}
                  className="min-h-[48px] rounded-2xl bg-primary/15 hover:bg-primary/25 text-primary border border-primary/35 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {acting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4" />
                  )}
                  <span>{lang === 'ar' ? 'عودة' : 'Resume'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={acting}
                onClick={() => onShiftAction('finish', current?.id)}
                className="min-h-[48px] rounded-2xl bg-tertiary/14 hover:bg-tertiary/22 text-tertiary border border-tertiary/35 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {acting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Square className="w-4 h-4" />
                )}
                <span>{lang === 'ar' ? 'إنهاء' : 'Finish'}</span>
              </button>
            </>
          )}
        </div>
      </section>

      {/* Booking Mode Switcher (2 Clear Options) */}
      <section className="space-y-3">
        <div className="flex items-center gap-2 text-xs font-extrabold text-on-surface">
          <Calendar className="w-4 h-4 text-primary" />
          <span>{lang === 'ar' ? 'حجز شفت جديد' : 'Book a Shift'}</span>
        </div>

        <div className={`grid gap-2 ${hasTemplates ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {hasTemplates && (
            <button
              type="button"
              onClick={() => setBookingMode('templates')}
              className={`min-h-[46px] px-3 rounded-2xl border text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
                bookingMode === 'templates'
                  ? 'bg-primary text-on-primary border-primary shadow-sm'
                  : 'bg-surface-container-low text-on-surface border-outline-variant/40 hover:bg-surface-container'
              }`}
            >
              <Building2 className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {lang === 'ar' ? 'اختر من شفتات المكتب' : 'Office Shifts'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setBookingMode('custom')}
            className={`min-h-[46px] px-3 rounded-2xl border text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
              bookingMode === 'custom' || !hasTemplates
                ? 'bg-primary text-on-primary border-primary shadow-sm'
                : 'bg-surface-container-low text-on-surface border-outline-variant/40 hover:bg-surface-container'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {lang === 'ar' ? 'حدّد وقتك وساعاتك بنفسك' : 'Set Your Own Hours'}
            </span>
          </button>
        </div>

        {/* Option 1: Office Shift Templates */}
        {bookingMode === 'templates' && hasTemplates ? (
          <div className="space-y-2.5">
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

            {shifts.templates.map((tpl) => {
              const bookedItem = shifts.bookedShifts.find(
                (b) =>
                  b.templateId === tpl.id &&
                  b.shiftDate === selectedDate &&
                  b.status !== 'ended' &&
                  !b.isCancelled
              );
              const isBookedForSelected = Boolean(bookedItem);
              const tplHours = calculateShiftHours(tpl.startTime, tpl.endTime);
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
                      <p
                        className="text-xs text-on-surface-variant font-telemetry mt-0.5"
                        dir="ltr"
                      >
                        {tpl.startTime} - {tpl.endTime}
                        {tplHours > 0 ? ` (${formatMoney(tplHours)}h)` : ''}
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
                        {acting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5" />
                        )}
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
        ) : (
          /* Option 2: Custom Flexible Hours & Multi-Day Selection (Always Available) */
          <div className="rounded-3xl bg-surface-container-low border border-outline-variant/40 p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-extrabold text-on-surface">
                {lang === 'ar'
                  ? 'اختر يوماً أو عدة أيام من الأسبوع'
                  : 'Select one or more days'}
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCustomError(null);
                    setCustomDates(days.map((d) => d.iso));
                  }}
                  className="px-2 py-1 rounded-lg bg-primary/12 text-primary text-[10px] font-extrabold cursor-pointer"
                >
                  {lang === 'ar' ? 'كل الأسبوع' : 'All Week'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomError(null);
                    setCustomDates([days[0].iso]);
                  }}
                  className="px-2 py-1 rounded-lg bg-surface-container-high text-on-surface-variant text-[10px] font-bold cursor-pointer"
                >
                  {lang === 'ar' ? 'اليوم فقط' : 'Today'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {days.map((day) => {
                const selected = customDates.includes(day.iso);
                return (
                  <button
                    key={day.iso}
                    type="button"
                    onClick={() => toggleCustomDate(day.iso)}
                    className={`min-h-[58px] px-1 py-2 rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition cursor-pointer ${
                      selected
                        ? 'bg-primary text-on-primary border-primary shadow-sm'
                        : 'bg-surface-container text-on-surface border-outline-variant/35 hover:border-primary/40'
                    }`}
                  >
                    <span className="truncate max-w-full leading-tight">
                      {lang === 'ar' ? day.shortDayAr : day.shortDayEn}
                    </span>
                    <span className="font-telemetry text-xs font-extrabold">{day.dayNum}</span>
                    {selected && <Check className="w-3 h-3" />}
                  </button>
                );
              })}
            </div>

            {/* Start / End Time Inputs */}
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5 block">
                <span className="text-[11px] font-bold text-on-surface-variant">
                  {lang === 'ar' ? 'وقت البداية' : 'Start Time'}
                </span>
                <input
                  type="time"
                  value={customStartTime}
                  onChange={(e) => {
                    setCustomError(null);
                    setCustomStartTime(e.target.value);
                  }}
                  dir="ltr"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container border border-outline-variant/40 text-sm font-telemetry font-extrabold text-on-surface focus:outline-none focus:border-primary"
                />
              </label>

              <label className="space-y-1.5 block">
                <span className="text-[11px] font-bold text-on-surface-variant">
                  {lang === 'ar' ? 'وقت النهاية' : 'End Time'}
                </span>
                <input
                  type="time"
                  value={customEndTime}
                  onChange={(e) => {
                    setCustomError(null);
                    setCustomEndTime(e.target.value);
                  }}
                  dir="ltr"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container border border-outline-variant/40 text-sm font-telemetry font-extrabold text-on-surface focus:outline-none focus:border-primary"
                />
              </label>
            </div>

            {/* Auto-Calculated Hours Summary */}
            <div className="rounded-2xl bg-primary/8 border border-primary/25 p-3 flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-on-surface">
                <p>
                  {lang === 'ar' ? 'ساعات اليوم:' : 'Hours/day:'}{' '}
                  <span className="font-telemetry font-extrabold text-primary">
                    {formatMoney(customHoursPerDay)} {lang === 'ar' ? 'ساعة' : 'hrs'}
                  </span>
                </p>
                {isCustomOvernight && (
                  <p className="text-[10px] text-on-surface-variant mt-0.5">
                    {lang === 'ar'
                      ? 'شفت ليلي يمتد لليوم التالي'
                      : 'Overnight shift ending next day'}
                  </p>
                )}
              </div>

              <div className="text-end">
                <p className="text-[10px] font-bold text-on-surface-variant">
                  {lang === 'ar'
                    ? `الإجمالي (${customDates.length} ${customDates.length === 1 ? 'يوم' : 'أيام'})`
                    : `Total (${customDates.length}d)`}
                </p>
                <p className="font-telemetry text-base font-extrabold text-primary tabular-nums">
                  {formatMoney(customTotalHours)} {lang === 'ar' ? 'ساعة' : 'hrs'}
                </p>
              </div>
            </div>

            {customError && (
              <p className="text-xs font-bold text-rose-500 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{customError}</span>
              </p>
            )}

            <button
              type="button"
              disabled={Boolean(bookingKey) || customDates.length === 0 || customHoursPerDay <= 0}
              onClick={() => void handleSubmitCustom()}
              className="w-full min-h-[48px] rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-md shadow-primary/20 cursor-pointer disabled:opacity-55"
            >
              {customBusy ? (
                <Loader2 className="w-4.5 h-4.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4.5 h-4.5" />
              )}
              <span>
                {lang === 'ar'
                  ? `احجز ${customDates.length === 1 ? 'هذا الشفت' : `${customDates.length} شفتات`} الآن`
                  : `Book ${customDates.length} Shift${customDates.length === 1 ? '' : 's'}`}
              </span>
            </button>
          </div>
        )}
      </section>

      {/* Actual Weekly Schedule & Total Hours */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-extrabold text-on-surface">
            <CalendarClock className="w-4 h-4 text-primary" />
            <span>{lang === 'ar' ? 'جدول الأسبوع الفعلي' : 'My Weekly Schedule'}</span>
          </div>
          <span className="px-2.5 py-1 rounded-xl bg-primary/12 text-primary text-[11px] font-extrabold tabular-nums">
            {lang === 'ar' ? 'إجمالي الساعات:' : 'Total:'}{' '}
            {formatMoney(weeklyTotals.totalPlannedHours)} {lang === 'ar' ? 'ساعة' : 'hrs'}
          </span>
        </div>

        {/* Summary Tiles */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-2xl bg-surface-container-low border border-outline-variant/30 p-2.5 text-center">
            <p className="text-[10px] font-bold text-on-surface-variant">
              {lang === 'ar' ? 'الشفتات' : 'Shifts'}
            </p>
            <p className="font-telemetry text-base font-extrabold text-on-surface tabular-nums mt-0.5">
              {weeklyTotals.totalCount}
            </p>
          </div>
          <div className="rounded-2xl bg-surface-container-low border border-outline-variant/30 p-2.5 text-center">
            <p className="text-[10px] font-bold text-on-surface-variant">
              {lang === 'ar' ? 'مجدولة' : 'Scheduled'}
            </p>
            <p className="font-telemetry text-base font-extrabold text-sky-500 tabular-nums mt-0.5">
              {weeklyTotals.scheduledCount}
            </p>
          </div>
          <div className="rounded-2xl bg-surface-container-low border border-outline-variant/30 p-2.5 text-center">
            <p className="text-[10px] font-bold text-on-surface-variant">
              {lang === 'ar' ? 'الساعات' : 'Hours'}
            </p>
            <p className="font-telemetry text-base font-extrabold text-primary tabular-nums mt-0.5">
              {formatMoney(weeklyTotals.totalPlannedHours)}
            </p>
          </div>
        </div>

        {loading && weeklySchedule.length === 0 ? (
          <div className="space-y-2">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-20 rounded-2xl bg-surface-container-low border border-outline-variant/30 animate-pulse"
              />
            ))}
          </div>
        ) : weeklySchedule.length === 0 ? (
          <div className="rounded-2xl bg-surface-container-low border border-dashed border-outline-variant/40 p-6 text-center text-xs text-on-surface-variant">
            {lang === 'ar'
              ? 'لا توجد شفتات مسجلة في جدولك هذا الأسبوع بعد.'
              : 'No shifts scheduled for this week yet.'}
          </div>
        ) : (
          <div className="space-y-2">
            {weeklySchedule.map((item) => {
              const statusMeta = getShiftStatusMeta(item, lang);
              const hours =
                typeof item.plannedHours === 'number' && item.plannedHours > 0
                  ? item.plannedHours
                  : calculateShiftHours(item.startTime, item.endTime);

              return (
                <article
                  key={item.id}
                  className="rounded-2xl bg-surface-container-low border border-outline-variant/35 p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-on-surface-variant">
                        {formatDayHeading(item.shiftDate, lang)}
                      </p>
                      <h4 className="text-sm font-extrabold text-on-surface truncate mt-0.5">
                        {item.name}
                      </h4>
                      <p
                        className="text-xs text-on-surface-variant font-telemetry mt-0.5"
                        dir="ltr"
                      >
                        {item.startTime} - {item.endTime}
                        {hours > 0
                          ? ` • ${formatMoney(hours)} ${lang === 'ar' ? 'ساعة' : 'h'}`
                          : ''}
                        {item.zoneName ? ` • ${item.zoneName}` : ''}
                      </p>
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border shrink-0 ${statusMeta.className}`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>

                  {/* Row-level Quick Actions: Start | Break | Resume | Finish | Cancel */}
                  {!item.isCancelled && item.status !== 'ended' && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-outline-variant/25">
                      {item.status === 'not_started' && (
                        <>
                          <button
                            type="button"
                            disabled={acting}
                            onClick={() => onShiftAction('start', item.id)}
                            className="flex-1 min-h-[38px] px-3 rounded-xl bg-primary/15 hover:bg-primary/25 text-primary border border-primary/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>{lang === 'ar' ? 'ابدأ' : 'Start'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={acting}
                            onClick={() => onShiftAction('cancel', item.id)}
                            className="flex-1 min-h-[38px] px-3 rounded-xl bg-rose-500/12 hover:bg-rose-500/20 text-rose-500 border border-rose-500/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>{lang === 'ar' ? 'إلغاء' : 'Cancel'}</span>
                          </button>
                        </>
                      )}

                      {item.status === 'active' && (
                        <>
                          <button
                            type="button"
                            disabled={acting}
                            onClick={() => onShiftAction('break', item.id)}
                            className="flex-1 min-h-[38px] px-3 rounded-xl bg-secondary/15 hover:bg-secondary/25 text-secondary border border-secondary/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                          >
                            <Coffee className="w-3.5 h-3.5" />
                            <span>{lang === 'ar' ? 'استراحة' : 'Break'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={acting}
                            onClick={() => onShiftAction('finish', item.id)}
                            className="flex-1 min-h-[38px] px-3 rounded-xl bg-tertiary/14 hover:bg-tertiary/22 text-tertiary border border-tertiary/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                          >
                            <Square className="w-3.5 h-3.5" />
                            <span>{lang === 'ar' ? 'إنهاء' : 'Finish'}</span>
                          </button>
                        </>
                      )}

                      {item.status === 'on_break' && (
                        <>
                          <button
                            type="button"
                            disabled={acting}
                            onClick={() => onShiftAction('end_break', item.id)}
                            className="flex-1 min-h-[38px] px-3 rounded-xl bg-primary/15 hover:bg-primary/25 text-primary border border-primary/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>{lang === 'ar' ? 'عودة' : 'Resume'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={acting}
                            onClick={() => onShiftAction('finish', item.id)}
                            className="flex-1 min-h-[38px] px-3 rounded-xl bg-tertiary/14 hover:bg-tertiary/22 text-tertiary border border-tertiary/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                          >
                            <Square className="w-3.5 h-3.5" />
                            <span>{lang === 'ar' ? 'إنهاء' : 'Finish'}</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
