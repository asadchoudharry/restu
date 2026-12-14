export type SupportedLocale = 'en';

export interface LocaleConfig {
  code: string;
  label: string;
  nativeLabel: string;
  dir: 'ltr' | 'rtl';
  status: 'active' | 'planned';
}

// Localization architecture ready for EN (active), Urdu & Arabic RTL (planned — unpublished until reviewed)
export const LOCALE_REGISTRY: LocaleConfig[] = [
  { code: 'en', label: 'English', nativeLabel: 'English', dir: 'ltr', status: 'active' },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو', dir: 'rtl', status: 'planned' },
  { code: 'ar', label: 'Arabic', nativeLabel: 'العربية', dir: 'rtl', status: 'planned' },
];

export const ACTIVE_LOCALE: LocaleConfig = LOCALE_REGISTRY[0];
