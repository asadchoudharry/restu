import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { ROUTE_MAP, SITE_META } from '@zb/data/routes';
import { PRODUCT_FAMILIES } from '@zb/data/products';

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function injectJsonLd(id: string, payload: Record<string, unknown> | null) {
  const existing = document.getElementById(id);
  if (existing) existing.remove();
  if (!payload) return;
  const script = document.createElement('script');
  script.id = id;
  script.type = 'application/ld+json';
  script.textContent = JSON.stringify(payload);
  document.head.appendChild(script);
}

const ROUTE_FAQ_SCHEMA: Record<string, Array<{ question: string; answer: string }>> = {
  '/pricing': [
    {
      question: 'How is Zill Bill pricing tailored to our restaurant?',
      answer:
        'Pricing is structured transparently around active branch count, kitchen screens or stations, and the specific Operqon modules enabled.',
    },
    {
      question: 'Can we start with Core POS and add modules later without switching plans?',
      answer:
        'Yes. Zill Bill is built around a modular Core plus À La Carte architecture so you can activate operational suites or regional integrations whenever ready.',
    },
    {
      question: 'Do we pay extra for third-party gateway or WhatsApp usage?',
      answer:
        'External integrations like JazzCash, Easypaisa, PRA, and Sendqon WhatsApp connect directly to your own merchant accounts.',
    },
  ],
  '/live-sandbox': [
    {
      question: 'What can I test in the Zill Bill Live POS & KDS Sandbox?',
      answer:
        'You can punch dine-in, takeaway, and delivery orders, apply modifiers and discounts, fire tickets to a live Kitchen Display board, and preview an 80mm fiscal receipt with QR code.',
    },
    {
      question: 'Does Zill Bill support Pakistan and GCC tax rules?',
      answer:
        'Yes. Zill Bill supports PRA/FBR fiscal invoicing in Pakistan as well as UAE VAT and Saudi ZATCA Phase 2 configurations across multi-currency markets.',
    },
  ],
};

function buildPageStructuredData(cleanPath: string, canonicalUrl: string, origin: string): Record<string, unknown> | null {
  if (cleanPath === '/live-sandbox') {
    return {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Zill Bill Live POS & KDS Interactive Sandbox',
      url: canonicalUrl,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'All',
      description:
        'Interactive browser-based restaurant Point of Sale, live Kitchen Display System, and 80mm fiscal receipt preview for Pakistan and GCC restaurant operations.',
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'PKR',
      },
      publisher: {
        '@type': 'Organization',
        name: SITE_META.brandName,
        url: origin,
      },
    };
  }

  if (cleanPath === '/pricing') {
    return {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Zill Bill Restaurant ROI Calculator & Modular Quote Builder',
      url: canonicalUrl,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'All',
      description:
        'Calculate monthly restaurant operational savings, food-cost leakage control, and configure a tailored Zill Bill modular stack across PKR, AED, SAR, and USD.',
    };
  }

  const productMatch = PRODUCT_FAMILIES.find((p) => p.slug === cleanPath);
  if (productMatch) {
    return {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: productMatch.name,
      url: canonicalUrl,
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Web, Android, iOS, Windows, Linux',
      description: productMatch.homepageSummary,
      brand: {
        '@type': 'Brand',
        name: SITE_META.brandName,
      },
      featureList: productMatch.homepageHighlights,
    };
  }

  if (cleanPath === '/') {
    return {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: SITE_META.brandName,
      url: origin,
      description: SITE_META.defaultDescription,
      publisher: {
        '@type': 'Organization',
        name: SITE_META.companyLegal,
        logo: `${origin}/assets/brand/logos/zill_bill_logo_primary.svg`,
      },
    };
  }

  return null;
}

export function RouteMetaManager() {
  const { pathname, hash } = useLocation();

  useEffect(() => {
    const cleanPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : '/';
    const route = ROUTE_MAP[cleanPath];
    const fallbackTitle =
      cleanPath === '/status'
        ? `System Status | ${SITE_META.brandName}`
        : cleanPath.startsWith('/admin')
          ? `Super Admin | ${SITE_META.brandName}`
          : cleanPath.startsWith('/t/')
            ? `Restaurant Workspace | ${SITE_META.brandName}`
            : `Page Not Found | ${SITE_META.brandName}`;
    const title = route ? route.title : fallbackTitle;
    const description = route ? route.description : SITE_META.defaultDescription;
    const isIndexable = route ? route.indexable : false;
    const origin = window.location.origin;
    const canonicalUrl = `${origin}${cleanPath}`;
    const ogImageUrl = `${origin}/assets/brand/og_share_card_1200x630.png`;

    document.title = title;
    upsertMeta('name', 'description', description);
    upsertMeta('name', 'robots', isIndexable ? 'index, follow' : 'noindex, nofollow');
    upsertMeta('property', 'og:type', 'website');
    upsertMeta('property', 'og:site_name', SITE_META.brandName);
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:url', canonicalUrl);
    upsertMeta('property', 'og:image', ogImageUrl);
    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:image', ogImageUrl);

    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', canonicalUrl);

    // 1. Dynamic BreadcrumbList JSON-LD
    if (route && route.path !== '/') {
      const chain: { name: string; item: string }[] = [];
      let cursor: typeof route | undefined = route;
      while (cursor) {
        chain.unshift({
          name: cursor.breadcrumbLabel,
          item: `${origin}${cursor.path}`,
        });
        cursor = cursor.parentPath ? ROUTE_MAP[cursor.parentPath] : undefined;
      }

      injectJsonLd('zb-breadcrumb-ld', {
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: chain.map((c, idx) => ({
          '@type': 'ListItem',
          position: idx + 1,
          name: c.name,
          item: c.item,
        })),
      });
    } else {
      injectJsonLd('zb-breadcrumb-ld', null);
    }

    // 2. Route-specific SoftwareApplication / WebApplication / WebSite JSON-LD
    injectJsonLd('zb-route-schema-ld', buildPageStructuredData(cleanPath, canonicalUrl, origin));

    // 3. Route-specific FAQPage JSON-LD
    const faqItems = ROUTE_FAQ_SCHEMA[cleanPath];
    if (faqItems && faqItems.length > 0) {
      injectJsonLd('zb-faq-schema-ld', {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: faqItems.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
          },
        })),
      });
    } else {
      injectJsonLd('zb-faq-schema-ld', null);
    }

    // Handle hash anchor scrolling or scroll to top on navigation
    if (hash) {
      const targetId = hash.slice(1);
      requestAnimationFrame(() => {
        const el = document.getElementById(targetId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [pathname, hash]);

  return null;
}
