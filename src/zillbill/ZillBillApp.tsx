import React from 'react';
import { ZillBillProvider, useZillBill } from './context/ZillBillContext';
import { RouterProvider, useRouter } from './lib/router';
import { MarketingLayout } from './website/MarketingLayout';
import {
  AboutPage,
  BookDemoPage,
  ContactPage,
  DirectAuthRedirectPage,
  EnterprisePage,
  HardwarePage,
  HelpPage,
  HomePage,
  HowItWorksPage,
  IntegrationsPage,
  LegalPage,
  ModulesPage,
  NotFoundPage,
  PartnersPage,
  PlatformPage,
  PricingPage,
  ProductDetailPage,
  ProductsOverviewPage,
  ProductToursPage,
  ResourcesPage,
  SolutionDetailPage,
  SolutionsIndexPage,
  SupportPage,
  WhatsNewPage,
} from './website/MarketingPages';
import { OnboardingPage } from './app/OnboardingPage';
import { CustomerDashboardPage } from './app/CustomerDashboardPage';
import { SuperAdminPage } from './admin/SuperAdminPage';
import { TenantHostView } from './tenant/TenantHostView';
import { BrandLogo } from './components/UiPrimitives';
import { QuickPreviewSwitcher } from './components/QuickPreviewSwitcher';

function ActiveRouteShell() {
  const { pathname, hostSurface, tenantSlug, tenantSubPath } = useRouter();
  const { exchangingAuthCode, authError, startLogin } = useZillBill();

  // Completing OIDC PKCE callback exchange
  if (exchangingAuthCode) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-2xl border border-[#101820]/12 bg-white p-8 text-center space-y-4">
          <div className="flex justify-center">
            <BrandLogo variant="dark" className="h-7 w-auto" />
          </div>
          <h1 className="text-lg font-bold text-[#101820]">Completing secure sign-in...</h1>
          <p className="text-sm text-[#64748B]">
            Verifying Keycloak PKCE S256 session on the server.
          </p>
        </div>
      </div>
    );
  }

  if (authError && (pathname === '/' || pathname === '/dashboard' || pathname === '/admin')) {
    return (
      <div className="min-h-screen bg-[#F7F8F3] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-8 text-center space-y-4">
          <h1 className="text-xl font-bold text-[#101820]">Sign-in could not be completed</h1>
          <p className="text-sm text-red-700">{authError}</p>
          <button
            type="button"
            onClick={() => void startLogin()}
            className="min-h-[44px] px-5 rounded-xl bg-[#C8F546] text-sm font-bold text-[#101820]"
          >
            Try logging in again
          </button>
        </div>
      </div>
    );
  }

  // 1. Tenant Subdomain Host (<slug>.zillbill.com or /t/:slug/...)
  if (hostSurface === 'tenant' && tenantSlug) {
    return <TenantHostView slug={tenantSlug} subPath={tenantSubPath} />;
  }

  // 2. App & Super Admin Host (app.zillbill.com or /dashboard, /onboarding, /admin)
  if (hostSurface === 'app') {
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      return <SuperAdminPage />;
    }
    if (pathname === '/onboarding') {
      return <OnboardingPage />;
    }
    return <CustomerDashboardPage />;
  }

  // 3. Public Marketing Website (zillbill.com — 29 clean routes + 404)
  let page: React.ReactNode;

  if (pathname === '/') {
    page = <HomePage />;
  } else if (pathname === '/platform') {
    page = <PlatformPage />;
  } else if (pathname === '/products') {
    page = <ProductsOverviewPage />;
  } else if (pathname.startsWith('/products/')) {
    const slug = pathname.slice('/products/'.length);
    page = <ProductDetailPage slug={slug} />;
  } else if (pathname === '/how-it-works') {
    page = <HowItWorksPage />;
  } else if (pathname === '/modules') {
    page = <ModulesPage />;
  } else if (pathname === '/pricing') {
    page = <PricingPage />;
  } else if (pathname === '/integrations') {
    page = <IntegrationsPage />;
  } else if (pathname === '/hardware') {
    page = <HardwarePage />;
  } else if (pathname === '/enterprise') {
    page = <EnterprisePage />;
  } else if (pathname === '/solutions') {
    page = <SolutionsIndexPage />;
  } else if (pathname.startsWith('/solutions/')) {
    const slug = pathname.slice('/solutions/'.length);
    page = <SolutionDetailPage slug={slug} />;
  } else if (pathname === '/resources') {
    page = <ResourcesPage />;
  } else if (pathname === '/product-tours') {
    page = <ProductToursPage />;
  } else if (pathname === '/help') {
    page = <HelpPage />;
  } else if (pathname === '/whats-new') {
    page = <WhatsNewPage />;
  } else if (pathname === '/about') {
    page = <AboutPage />;
  } else if (pathname === '/book-demo') {
    page = <BookDemoPage />;
  } else if (pathname === '/contact') {
    page = <ContactPage />;
  } else if (pathname === '/partners') {
    page = <PartnersPage />;
  } else if (pathname === '/support') {
    page = <SupportPage />;
  } else if (pathname === '/privacy') {
    page = <LegalPage kind="privacy" />;
  } else if (pathname === '/terms') {
    page = <LegalPage kind="terms" />;
  } else if (pathname === '/login') {
    page = <DirectAuthRedirectPage mode="login" />;
  } else if (pathname === '/get-started') {
    page = <DirectAuthRedirectPage mode="signup" />;
  } else {
    page = <NotFoundPage />;
  }

  return <MarketingLayout>{page}</MarketingLayout>;
}

export default function ZillBillApp() {
  return (
    <RouterProvider>
      <ZillBillProvider>
        <ActiveRouteShell />
        <QuickPreviewSwitcher />
      </ZillBillProvider>
    </RouterProvider>
  );
}
