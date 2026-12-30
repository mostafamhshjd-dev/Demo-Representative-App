import React from 'react';
import { Download, Sparkles, X } from 'lucide-react';
import type { AppUpdateInfo, Language } from '../types/courier';

interface UpdatePromptModalProps {
  update: AppUpdateInfo | null;
  lang: Language;
  onDismiss: () => void;
}

export const UpdatePromptModal: React.FC<UpdatePromptModalProps> = ({
  update,
  lang,
  onDismiss,
}) => {
  if (!update || !update.apkUrl) return null;

  const isForced = Boolean(update.forceUpdate);
  const versionLabel = update.versionName.startsWith('v')
    ? update.versionName
    : `v${update.versionName}`;

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-end sm:items-center justify-center p-4 bg-black/75"
      onClick={() => {
        if (!isForced) onDismiss();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-sm rounded-3xl bg-surface-container-low border border-primary/40 p-5 shadow-2xl space-y-4 animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-primary/15 border border-primary/35 text-primary flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-extrabold text-on-surface leading-snug">
                {lang === 'ar'
                  ? `يتوفر تحديث جديد (${versionLabel})`
                  : `New Update Available (${versionLabel})`}
              </h2>
              <p className="text-[11px] font-semibold text-on-surface-variant mt-0.5">
                {isForced
                  ? lang === 'ar'
                    ? 'تحديث ضروري لمتابعة العمل بأفضل أداء'
                    : 'Required update to continue'
                  : lang === 'ar'
                    ? 'تحسينات وإصلاحات جديدة لتطبيق المندوب'
                    : 'New improvements and fixes'}
              </p>
            </div>
          </div>

          {!isForced && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
              className="w-8 h-8 rounded-full bg-surface-container-high text-on-surface-variant flex items-center justify-center cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {update.releaseNotes && (
          <div className="rounded-2xl bg-surface-container border border-outline-variant/30 p-3 text-xs text-on-surface-variant leading-relaxed whitespace-pre-line max-h-40 overflow-y-auto">
            {update.releaseNotes}
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          <a
            href={update.apkUrl}
            target="_system"
            rel="noopener noreferrer"
            className="w-full min-h-[48px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary font-display text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 active:scale-[0.99] transition"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>{lang === 'ar' ? 'تحديث الآن' : 'Update Now'}</span>
          </a>

          {!isForced && (
            <button
              type="button"
              onClick={onDismiss}
              className="w-full min-h-[42px] px-4 rounded-2xl bg-surface-container-high hover:bg-surface-bright text-on-surface-variant font-display text-xs font-bold cursor-pointer transition"
            >
              {lang === 'ar' ? 'لاحقاً' : 'Later'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
