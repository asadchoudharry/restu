import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type HostSurface = 'marketing' | 'app' | 'tenant';

export interface RouteState {
  pathname: string;
  search: string;
  hostSurface: HostSurface;
  tenantSlug: string | null;
  tenantSubPath: string;
  navigate: (to: string, options?: { replace?: boolean }) => void;
}

const RouterContext = createContext<RouteState | null>(null);

export function normalizeCleanPath(rawPath: string): string {
  let p = rawPath || '/';
  if (!p.startsWith('/')) p = `/${p}`;
  if (/\/index\.html$/i.test(p)) {
    p = p.replace(/\/index\.html$/i, '/');
  } else if (/\.html$/i.test(p)) {
    p = p.replace(/\.html$/i, '');
  }
  if (p.length > 1 && p.endsWith('/')) {
    p = p.slice(0, -1);
  }
  return p || '/';
}

export function resolveSurfaceFromLocation(hostname: string, pathname: string): {
  hostSurface: HostSurface;
  tenantSlug: string | null;
  tenantSubPath: string;
} {
  const h = hostname.toLowerCase();
  const clean = normalizeCleanPath(pathname);

  // Production multi-host detection
  if (h === 'app.zillbill.com') {
    return { hostSurface: 'app', tenantSlug: null, tenantSubPath: '' };
  }
  if (h.endsWith('.zillbill.com') && h !== 'www.zillbill.com' && h !== 'api.zillbill.com') {
    const slug = h.slice(0, -'.zillbill.com'.length);
    return { hostSurface: 'tenant', tenantSlug: slug, tenantSubPath: clean };
  }

  // Single-host preview path prefix resolution
  const tenantMatch = clean.match(/^\/t\/([a-z0-9-]+)(\/.*)?$/i);
  if (tenantMatch) {
    return {
      hostSurface: 'tenant',
      tenantSlug: tenantMatch[1].toLowerCase(),
      tenantSubPath: normalizeCleanPath(tenantMatch[2] || '/'),
    };
  }

  if (
    clean === '/dashboard' ||
    clean === '/onboarding' ||
    clean === '/admin' ||
    clean.startsWith('/admin/')
  ) {
    return { hostSurface: 'app', tenantSlug: null, tenantSubPath: '' };
  }

  return { hostSurface: 'marketing', tenantSlug: null, tenantSubPath: '' };
}

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const [loc, setLoc] = useState(() => ({
    pathname: normalizeCleanPath(window.location.pathname),
    search: window.location.search,
  }));

  useEffect(() => {
    // Strip any accidental .html suffix client-side as well
    const clean = normalizeCleanPath(window.location.pathname);
    if (clean !== window.location.pathname && window.location.pathname !== '/') {
      window.history.replaceState({}, '', `${clean}${window.location.search}`);
    }
    const onPopState = () => {
      setLoc({
        pathname: normalizeCleanPath(window.location.pathname),
        search: window.location.search,
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    if (/^https?:\/\//i.test(to)) {
      window.location.assign(to);
      return;
    }
    const [rawPath, rawSearch] = to.split('?');
    const cleanPath = normalizeCleanPath(rawPath);
    const search = rawSearch ? `?${rawSearch}` : '';
    const full = `${cleanPath}${search}`;
    if (options?.replace) {
      window.history.replaceState({}, '', full);
    } else {
      window.history.pushState({}, '', full);
    }
    setLoc({ pathname: cleanPath, search });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const resolved = useMemo(
    () => resolveSurfaceFromLocation(window.location.hostname, loc.pathname),
    [loc.pathname]
  );

  const value: RouteState = useMemo(
    () => ({
      pathname: loc.pathname,
      search: loc.search,
      ...resolved,
      navigate,
    }),
    [loc.pathname, loc.search, resolved, navigate]
  );

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouteState {
  const ctx = useContext(RouterContext);
  if (!ctx) throw new Error('useRouter must be used inside RouterProvider');
  return ctx;
}

export function ZbLink({
  to,
  className,
  children,
  onClick,
  ariaLabel,
  target,
  rel,
}: {
  to: string;
  className?: string;
  children: React.ReactNode;
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  ariaLabel?: string;
  target?: string;
  rel?: string;
}) {
  const { navigate } = useRouter();
  const isExternal = /^https?:\/\//i.test(to) || to.startsWith('mailto:');

  return (
    <a
      href={to}
      className={className}
      aria-label={ariaLabel}
      target={target}
      rel={target === '_blank' ? rel || 'noopener noreferrer' : rel}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented) return;
        if (isExternal || target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
          return;
        }
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}

export function useDocumentMeta(meta: {
  title: string;
  description: string;
  canonicalPath?: string;
}) {
  useEffect(() => {
    document.title = meta.title;
    const setMeta = (selector: string, attr: string, value: string) => {
      let el = document.querySelector(selector);
      if (!el) {
        el = document.createElement('meta');
        const match = selector.match(/\[(name|property)="([^"]+)"\]/);
        if (match) el.setAttribute(match[1], match[2]);
        document.head.appendChild(el);
      }
      el.setAttribute(attr, value);
    };

    setMeta('meta[name="description"]', 'content', meta.description);
    setMeta('meta[property="og:title"]', 'content', meta.title);
    setMeta('meta[property="og:description"]', 'content', meta.description);
    setMeta('meta[name="twitter:title"]', 'content', meta.title);
    setMeta('meta[name="twitter:description"]', 'content', meta.description);

    const cleanPath = normalizeCleanPath(meta.canonicalPath || window.location.pathname);
    const canonicalUrl = `https://zillbill.com${cleanPath === '/' ? '/' : cleanPath}`;
    let link = document.querySelector('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.setAttribute('rel', 'canonical');
      document.head.appendChild(link);
    }
    link.setAttribute('href', canonicalUrl);
    setMeta('meta[property="og:url"]', 'content', canonicalUrl);
  }, [meta.title, meta.description, meta.canonicalPath]);
}
