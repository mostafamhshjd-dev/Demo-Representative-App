import React, { useEffect, useState } from 'react';
import { Building2, ChevronLeft, ChevronRight, ShieldAlert } from 'lucide-react';
import webstackLogo from '../assets/webstack-logo.png';
import { CourierProfile, Language, TenantBranding } from '../types/courier';
import { t } from '../i18n/translations';
import { DEFAULT_COMPANY_NAME, getBakedTenantLogoUrl } from '../config/api.js';

interface AppHeaderProps {
  title: string;
  courier: CourierProfile;
  branding?: TenantBranding | null;
  tenantSlug?: string;
  brandingLoading?: boolean;
  lang: Language;
  isOnline?: boolean;
  showBack?: boolean;
  showEmergencyBtn?: boolean;
  onEmergencyClick?: () => void;
  onBack?: () => void;
  onAvatarClick?: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  title,
  courier,
  branding,
  tenantSlug,
  brandingLoading = false,
  lang,
  isOnline = true,
  showBack,
  showEmergencyBtn = false,
  onEmergencyClick,
  onBack,
  onAvatarClick,
}) => {
  const [logoError, setLogoError] = useState(false);
  const [bakedLogoError, setBakedLogoError] = useState(false);

  useEffect(() => {
    setLogoError(false);
  }, [branding?.logoUrl]);

  const hasTenant = Boolean((tenantSlug || branding?.slug || '').trim());
  const bakedTenantLogoUrl = getBakedTenantLogoUrl();
  const resolvedBrandName =
    (lang === 'ar' ? branding?.nameAr : branding?.nameEn) || branding?.name || '';
  const activeLogoSrc =
    branding?.logoUrl && !logoError
      ? branding.logoUrl
      : hasTenant && !bakedLogoError
        ? bakedTenantLogoUrl
        : !hasTenant
          ? webstackLogo
          : '';
  const brandShortName =
    resolvedBrandName || (hasTenant ? DEFAULT_COMPANY_NAME : t(lang, 'appShort'));
  const isBrandingPending =
    hasTenant && brandingLoading && !brandShortName && !activeLogoSrc;
  const handleLogoError = () => {
    if (branding?.logoUrl && !logoError) {
      setLogoError(true);
    } else {
      setBakedLogoError(true);
    }
  };

  const initials = String(courier?.name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('');

  return (
    <header className="fixed top-0 inset-x-0 z-40 bg-surface-container-low/95 border-b border-outline-variant/25 pt-safe shadow-sm">
      <div className="max-w-2xl mx-auto h-15 px-2.5 sm:px-4 flex items-center justify-between gap-1.5 sm:gap-3">
        <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
          {showBack ? (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-surface-container hover:bg-surface-container-high flex items-center justify-center text-on-surface active:scale-95 transition cursor-pointer shrink-0 flex-none"
            >
              {lang === 'ar' ? (
                <ChevronRight className="w-5 h-5" />
              ) : (
                <ChevronLeft className="w-5 h-5" />
              )}
            </button>
          ) : isBrandingPending ? (
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-surface-container-high animate-pulse shrink-0 flex-none" />
          ) : activeLogoSrc ? (
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white p-1 flex items-center justify-center shadow-sm shrink-0 flex-none overflow-hidden">
              <img
                src={activeLogoSrc}
                alt={brandShortName || 'Company Logo'}
                onError={handleLogoError}
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-surface-container-high border border-outline-variant/30 flex items-center justify-center text-on-surface-variant shrink-0 flex-none">
              <Building2 className="w-4 h-4" />
            </div>
          )}

          <div className="flex flex-col min-w-0 flex-1 overflow-hidden">
            {isBrandingPending ? (
              <span className="h-2.5 w-16 sm:w-20 rounded-full bg-surface-container-high animate-pulse" />
            ) : brandShortName ? (
              <span className="text-[10.5px] sm:text-[11px] text-on-surface-variant font-medium leading-none truncate">
                {brandShortName}
              </span>
            ) : null}
            <h1 className="font-display text-[13px] sm:text-base font-bold text-on-surface truncate leading-tight mt-0.5">
              {title}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-none">
          {showEmergencyBtn && onEmergencyClick ? (
            <button
              type="button"
              onClick={onEmergencyClick}
              aria-label={lang === 'ar' ? 'طوارئ / نقل' : 'SOS / Transfer'}
              className="min-h-[34px] px-2 sm:px-2.5 rounded-full bg-tertiary/15 hover:bg-tertiary/25 border border-tertiary/40 text-tertiary text-[10.5px] sm:text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer active:scale-95 transition whitespace-nowrap shrink-0 flex-none"
            >
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">{lang === 'ar' ? 'طوارئ / نقل' : 'SOS'}</span>
            </button>
          ) : (
            <span
              className={`inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] leading-none font-bold border whitespace-nowrap shrink-0 flex-none ${
                isOnline
                  ? 'bg-primary/15 border-primary/30 text-primary'
                  : 'bg-surface-container-high border-outline-variant/40 text-on-surface-variant'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shrink-0 flex-none ${
                  isOnline ? 'bg-primary' : 'bg-outline'
                }`}
              />
              <span className="whitespace-nowrap">
                {isOnline ? t(lang, 'online') : t(lang, 'offline')}
              </span>
            </span>
          )}

          <button
            type="button"
            onClick={onAvatarClick}
            aria-label={t(lang, 'navProfile')}
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-surface-container-high ring-2 ring-primary/40 flex items-center justify-center overflow-hidden text-xs font-bold text-primary cursor-pointer shrink-0 flex-none"
          >
            {courier.avatarUrl ? (
              <img
                src={courier.avatarUrl}
                alt={courier.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <span>{initials || 'WS'}</span>
            )}
          </button>
        </div>
      </div>
    </header>
  );
};
