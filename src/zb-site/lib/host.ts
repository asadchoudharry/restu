import { useMemo } from 'react';

export type HostKind = 'marketing' | 'app' | 'tenant';

export interface HostContext {
  kind: HostKind;
  tenantSlug: string | null;
  isProductionDomain: boolean;
  hostname: string;
  isCustomDomain?: boolean;
}

const RESERVED_SUBDOMAINS = new Set(['www', 'app', 'api']);

export function getHostContext(): HostContext {
  if (typeof window === 'undefined') {
    return {
      kind: 'marketing',
      tenantSlug: null,
      isProductionDomain: false,
      hostname: 'localhost',
    };
  }

  const hostname = window.location.hostname.toLowerCase();

  if (hostname === 'zillbill.com' || hostname === 'www.zillbill.com') {
    return { kind: 'marketing', tenantSlug: null, isProductionDomain: true, hostname };
  }

  if (hostname === 'app.zillbill.com') {
    return { kind: 'app', tenantSlug: null, isProductionDomain: true, hostname };
  }

  if (hostname.endsWith('.zillbill.com')) {
    const slug = hostname.slice(0, -'.zillbill.com'.length);
    if (slug && !RESERVED_SUBDOMAINS.has(slug)) {
      return { kind: 'tenant', tenantSlug: slug, isProductionDomain: true, hostname };
    }
  }

  // Verified tenant custom domain (dashboard -> Custom Domain): any other real
  // hostname is resolved against /tenant-portal/resolve-domain by App.tsx.
  const isLocalOrPreview = hostname === 'localhost' || hostname.endsWith('.sslip.io') || hostname.endsWith('.ai.studio') || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
  if (!isLocalOrPreview) {
    return { kind: 'tenant', tenantSlug: null, isProductionDomain: true, hostname, isCustomDomain: true };
  }
  return { kind: 'marketing', tenantSlug: null, isProductionDomain: false, hostname };
}

export function useHostContext(): HostContext {
  return useMemo(() => getHostContext(), []);
}

export function getTenantHref(slug: string, surfacePath = ''): string {
  const ctx = getHostContext();
  const normalized = surfacePath
    ? surfacePath.startsWith('/')
      ? surfacePath
      : `/${surfacePath}`
    : '';
  if (ctx.isProductionDomain) {
    return `https://${slug}.zillbill.com${normalized}`;
  }
  return `/t/${slug}${normalized}`;
}

export function getAppHref(path = '/dashboard'): string {
  // Unified app: dashboard/login live on zillbill.com itself. Never send
  // users to the legacy app host (different deployment, root 404).
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const ctx = getHostContext();
  if (ctx.isProductionDomain && ctx.kind === 'tenant') {
    return `https://zillbill.com${normalized}`;
  }
  return normalized;
}

export function getMarketingHref(path = '/'): string {
  const ctx = getHostContext();
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (ctx.isProductionDomain && ctx.kind !== 'marketing') {
    return `https://zillbill.com${normalized}`;
  }
  return normalized;
}
