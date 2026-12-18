import { safeLazy } from '@/src/lib/safe-lazy';
import { Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SiteLayout } from '@zb/components/SiteLayout';
import { FeedbackProvider } from '@zb/components/ui/FeedbackProvider';
import { PreviewModeBar } from '@zb/components/ui/PreviewModeBar';
import { AuthProvider } from '@zb/context/AuthContext';
import { useHostContext } from '@zb/lib/host';
const HomePage = safeLazy(() => import('@zb/pages/HomePage'));

/* ── Marketing Website Pages (zillbill.com / www.zillbill.com) ── */
const PlatformPage = safeLazy(() => import('@zb/pages/PlatformPage'));
const ProductsOverviewPage = safeLazy(() => import('@zb/pages/ProductsOverviewPage'));
const PosProductPage = safeLazy(() => import('@zb/pages/products/PosProductPage'));
const ConnectProductPage = safeLazy(() => import('@zb/pages/products/ConnectProductPage'));
const PayProductPage = safeLazy(() => import('@zb/pages/products/PayProductPage'));
const KitchenProductPage = safeLazy(() => import('@zb/pages/products/KitchenProductPage'));
const InsightsProductPage = safeLazy(() => import('@zb/pages/products/InsightsProductPage'));
const HowItWorksPage = safeLazy(() => import('@zb/pages/HowItWorksPage'));
const ModulesPage = safeLazy(() => import('@zb/pages/ModulesPage'));
const PricingPage = safeLazy(() => import('@zb/pages/PricingPage'));
const SystemStatusPage = safeLazy(() => import('@zb/pages/SystemStatusPage').then((m) => ({ default: m.SystemStatusPage })));
const IntegrationsPage = safeLazy(() => import('@zb/pages/IntegrationsPage'));
const HardwarePage = safeLazy(() => import('@zb/pages/HardwarePage'));
const EnterprisePage = safeLazy(() => import('@zb/pages/EnterprisePage'));
const SolutionsOverviewPage = safeLazy(() => import('@zb/pages/SolutionsOverviewPage'));
const SolutionDetailPage = safeLazy(() => import('@zb/pages/SolutionDetailPage'));
const ResourcesPage = safeLazy(() => import('@zb/pages/ResourcesPage'));
const ProductToursPage = safeLazy(() => import('@zb/pages/ProductToursPage'));
const LiveSandboxPage = safeLazy(() => import('@zb/pages/LiveSandboxPage'));
const HelpCenterPage = safeLazy(() => import('@zb/pages/HelpCenterPage'));
const WhatsNewPage = safeLazy(() => import('@zb/pages/WhatsNewPage'));
const NotFoundPage = safeLazy(() => import('@zb/pages/NotFoundPage'));

const AboutPage = safeLazy(() => import('@zb/pages/CompanyPages').then((m) => ({ default: m.AboutPage })));
const BookDemoPage = safeLazy(() => import('@zb/pages/CompanyPages').then((m) => ({ default: m.BookDemoPage })));
const ContactPage = safeLazy(() => import('@zb/pages/CompanyPages').then((m) => ({ default: m.ContactPage })));
const PartnersPage = safeLazy(() => import('@zb/pages/CompanyPages').then((m) => ({ default: m.PartnersPage })));
const SupportPage = safeLazy(() => import('@zb/pages/CompanyPages').then((m) => ({ default: m.SupportPage })));
const PrivacyPage = safeLazy(() => import('@zb/pages/CompanyPages').then((m) => ({ default: m.PrivacyPage })));
const TermsPage = safeLazy(() => import('@zb/pages/CompanyPages').then((m) => ({ default: m.TermsPage })));

/* ── Native Auth + App Pages (app.zillbill.com & single-host preview) ── */
const NativeAuthPage = safeLazy(() =>
  import('@zb/pages/auth/NativeAuthPage').then((m) => ({ default: m.NativeAuthPage }))
);
const ResetPasswordPage = safeLazy(() =>
  import('@zb/pages/auth/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
);
const OnboardingPage = safeLazy(() =>
  import('@zb/pages/app/OnboardingPage').then((m) => ({ default: m.OnboardingPage }))
);
const CustomerDashboardPage = safeLazy(() =>
  import('@zb/pages/app/CustomerDashboardPage').then((m) => ({ default: m.CustomerDashboardPage }))
);
const AdminOverviewPage = safeLazy(() =>
  import('@zb/pages/admin/AdminOverviewPage').then((m) => ({ default: m.AdminOverviewPage }))
);
const AdminTenantsPage = safeLazy(() =>
  import('@zb/pages/admin/AdminTenantsPage').then((m) => ({ default: m.AdminTenantsPage }))
);
const AdminInvoicesPage = safeLazy(() =>
  import('@zb/pages/admin/AdminInvoicesPage').then((m) => ({ default: m.AdminInvoicesPage }))
);
const AdminDemoRequestsPage = safeLazy(() =>
  import('@zb/pages/admin/AdminDemoRequestsPage').then((m) => ({ default: m.AdminDemoRequestsPage }))
);
const AdminPlansPage = safeLazy(() =>
  import('@zb/pages/admin/AdminPlansPage').then((m) => ({ default: m.AdminPlansPage }))
);
const AdminModulesPage = safeLazy(() =>
  import('@zb/pages/admin/AdminModulesPage').then((m) => ({ default: m.AdminModulesPage }))
);
const AdminCommsAndEmailPage = safeLazy(() =>
  import('@zb/pages/admin/AdminCommsAndEmailPage').then((m) => ({ default: m.AdminCommsAndEmailPage }))
);
const AdminCrmPipelinePage = safeLazy(() =>
  import('@zb/pages/admin/AdminCrmPipelinePage').then((m) => ({ default: m.AdminCrmPipelinePage }))
);
const AdminSlaAndWhatsappPage = safeLazy(() =>
  import('@zb/pages/admin/AdminSlaAndWhatsappPage').then((m) => ({ default: m.AdminSlaAndWhatsappPage }))
);
const AdminRemindersAndBillingPage = safeLazy(() =>
  import('@zb/pages/admin/AdminRemindersAndBillingPage').then((m) => ({ default: m.AdminRemindersAndBillingPage }))
);
const AdminPlatformHealthPage = safeLazy(() =>
  import('@zb/pages/admin/AdminPlatformHealthPage').then((m) => ({ default: m.AdminPlatformHealthPage }))
);
const AdminTeamRolesPage = safeLazy(() =>
  import('@zb/pages/admin/AdminTeamRolesPage').then((m) => ({ default: m.AdminTeamRolesPage }))
);
const AdminHiddenDemoPage = safeLazy(() =>
  import('@zb/pages/admin/AdminHiddenDemoPage').then((m) => ({ default: m.AdminHiddenDemoPage }))
);
const AdminProfilePage = safeLazy(() =>
  import('@zb/pages/admin/AdminProfilePage').then((m) => ({ default: m.AdminProfilePage }))
);

/* ── Live Tenant Workspace & POS Runtime (<slug>.zillbill.com or /t/:slug/*) ── */
const TenantHostRouter = safeLazy(() =>
  import('@zb/pages/tenant/TenantHostRouter').then((m) => ({ default: m.TenantHostRouter }))
);

function RouteLoadingFallback() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-8">
      <div className="text-sm text-[#64748B]">Loading Zill Bill…</div>
    </div>
  );
}

function MarketingShell({ children }: { children: React.ReactNode }) {
  return (
    <SiteLayout>
      <Suspense fallback={<RouteLoadingFallback />}>{children}</Suspense>
    </SiteLayout>
  );
}

function HostRouter() {
  const host = useHostContext();
  const [customSlug, setCustomSlug] = useState<string | null>(null);
  const [customChecked, setCustomChecked] = useState(false);
  useEffect(() => {
    if (!host.isCustomDomain) return;
    fetch(`/api/v1/tenant-portal/resolve-domain?domain=${encodeURIComponent(host.hostname)}`)
      .then(async (r) => { if (r.ok) { const d = await r.json(); setCustomSlug(d.tenantSlug || null); } })
      .catch(() => undefined)
      .finally(() => setCustomChecked(true));
  }, [host.isCustomDomain, host.hostname]);
  if (host.isCustomDomain) {
    if (!customChecked) return <RouteLoadingFallback />;
    if (customSlug) return (<Suspense fallback={<RouteLoadingFallback />}><TenantHostRouter slug={customSlug} /></Suspense>);
    return (<div className="min-h-screen grid place-items-center p-6 text-center"><div><h1 className="text-xl font-bold">Domain not connected yet</h1><p className="text-sm text-slate-600 mt-2">{host.hostname} is not verified for a restaurant workspace. Add it in Dashboard → Custom Domain, point DNS, then verify.</p></div></div>);
  }

  // Production app.zillbill.com dedicated host
  if (host.isProductionDomain && host.kind === 'app') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/login" element={<NativeAuthPage mode="login" />} />
          <Route path="/signup" element={<NativeAuthPage mode="signup" />} />
          <Route path="/get-started" element={<NativeAuthPage mode="signup" />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/dashboard" element={<CustomerDashboardPage />} />
          <Route path="/admin" element={<AdminOverviewPage />} />
          <Route path="/admin/tenants" element={<AdminTenantsPage />} />
          <Route path="/admin/invoices" element={<AdminInvoicesPage />} />
          <Route path="/admin/reminders" element={<AdminRemindersAndBillingPage />} />
          <Route path="/admin/demo-requests" element={<AdminDemoRequestsPage />} />
          <Route path="/admin/health" element={<AdminPlatformHealthPage />} />
          <Route path="/admin/team" element={<AdminTeamRolesPage />} />
          <Route path="/admin/comms" element={<AdminCommsAndEmailPage />} />
          <Route path="/admin/crm" element={<AdminCrmPipelinePage />} />
          <Route path="/admin/sla-reports" element={<AdminSlaAndWhatsappPage />} />
          <Route path="/admin/plans" element={<AdminPlansPage />} />
          <Route path="/admin/modules" element={<AdminModulesPage />} />
          <Route path="/admin/profile" element={<AdminProfilePage />} />
          <Route path="/admin/login" element={<NativeAuthPage mode="login" adminLogin />} />
          <Route path="/admin/hidden-demo" element={<AdminHiddenDemoPage />} />
          <Route path="/status" element={<SystemStatusPage />} />
          <Route path="/t/:slug/*" element={<TenantHostRouter />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Suspense>
    );
  }

  // Production <slug>.zillbill.com dedicated tenant host
  if (host.isProductionDomain && host.kind === 'tenant') {
    return (
      <Suspense fallback={<RouteLoadingFallback />}>
        <TenantHostRouter slug={host.tenantSlug || 'rektrs'} />
      </Suspense>
    );
  }

  // Unified router (zillbill.com marketing host + single-host preview with full SaaS + Live POS routes)
  return (
    <Suspense fallback={<RouteLoadingFallback />}>
      <Routes>
        {/* App / Auth / Onboarding / Customer Dashboard / Super Admin */}
        <Route path="/login" element={<NativeAuthPage mode="login" />} />
        <Route path="/signup" element={<NativeAuthPage mode="signup" />} />
        <Route path="/get-started" element={<NativeAuthPage mode="signup" />} />
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/dashboard" element={<CustomerDashboardPage />} />
        <Route path="/admin" element={<AdminOverviewPage />} />
        <Route path="/admin/tenants" element={<AdminTenantsPage />} />
        <Route path="/admin/invoices" element={<AdminInvoicesPage />} />
        <Route path="/admin/reminders" element={<AdminRemindersAndBillingPage />} />
        <Route path="/admin/demo-requests" element={<AdminDemoRequestsPage />} />
        <Route path="/admin/health" element={<AdminPlatformHealthPage />} />
        <Route path="/admin/team" element={<AdminTeamRolesPage />} />
        <Route path="/admin/comms" element={<AdminCommsAndEmailPage />} />
        <Route path="/admin/crm" element={<AdminCrmPipelinePage />} />
        <Route path="/admin/sla-reports" element={<AdminSlaAndWhatsappPage />} />
        <Route path="/admin/plans" element={<AdminPlansPage />} />
          <Route path="/admin/modules" element={<AdminModulesPage />} />
          <Route path="/admin/profile" element={<AdminProfilePage />} />
          <Route path="/admin/login" element={<NativeAuthPage mode="login" adminLogin />} />
          <Route path="/admin/hidden-demo" element={<AdminHiddenDemoPage />} />

        {/* Live Provisioned Restaurant Workspaces & POS (/t/:slug/*) */}
        <Route path="/t/:slug/*" element={<TenantHostRouter />} />
        <Route path="/t/:slug" element={<TenantHostRouter />} />

        {/* Public Zill Bill Marketing Website */}
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/" element={<MarketingShell><HomePage /></MarketingShell>} />
        <Route path="/platform" element={<MarketingShell><PlatformPage /></MarketingShell>} />
        <Route path="/products" element={<MarketingShell><ProductsOverviewPage /></MarketingShell>} />
        <Route path="/products/pos" element={<MarketingShell><PosProductPage /></MarketingShell>} />
        <Route path="/products/connect" element={<MarketingShell><ConnectProductPage /></MarketingShell>} />
        <Route path="/products/pay" element={<MarketingShell><PayProductPage /></MarketingShell>} />
        <Route path="/products/kitchen" element={<MarketingShell><KitchenProductPage /></MarketingShell>} />
        <Route path="/products/insights" element={<MarketingShell><InsightsProductPage /></MarketingShell>} />
        <Route path="/how-it-works" element={<MarketingShell><HowItWorksPage /></MarketingShell>} />
        <Route path="/modules" element={<MarketingShell><ModulesPage /></MarketingShell>} />
        <Route path="/pricing" element={<MarketingShell><PricingPage /></MarketingShell>} />
        <Route path="/status" element={<MarketingShell><SystemStatusPage /></MarketingShell>} />
        <Route path="/integrations" element={<MarketingShell><IntegrationsPage /></MarketingShell>} />
        <Route path="/hardware" element={<MarketingShell><HardwarePage /></MarketingShell>} />
        <Route path="/enterprise" element={<MarketingShell><EnterprisePage /></MarketingShell>} />
        <Route path="/solutions" element={<MarketingShell><SolutionsOverviewPage /></MarketingShell>} />
        <Route path="/solutions/:slug" element={<MarketingShell><SolutionDetailPage /></MarketingShell>} />
        <Route path="/resources" element={<MarketingShell><ResourcesPage /></MarketingShell>} />
        <Route path="/product-tours" element={<MarketingShell><ProductToursPage /></MarketingShell>} />
        <Route path="/live-sandbox" element={<MarketingShell><LiveSandboxPage /></MarketingShell>} />
        <Route path="/help" element={<MarketingShell><HelpCenterPage /></MarketingShell>} />
        <Route path="/whats-new" element={<MarketingShell><WhatsNewPage /></MarketingShell>} />
        <Route path="/about" element={<MarketingShell><AboutPage /></MarketingShell>} />
        <Route path="/book-demo" element={<MarketingShell><BookDemoPage /></MarketingShell>} />
        <Route path="/contact" element={<MarketingShell><ContactPage /></MarketingShell>} />
        <Route path="/partners" element={<MarketingShell><PartnersPage /></MarketingShell>} />
        <Route path="/support" element={<MarketingShell><SupportPage /></MarketingShell>} />
        <Route path="/privacy" element={<MarketingShell><PrivacyPage /></MarketingShell>} />
        <Route path="/terms" element={<MarketingShell><TermsPage /></MarketingShell>} />
        <Route path="*" element={<MarketingShell><NotFoundPage /></MarketingShell>} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <FeedbackProvider>
      <AuthProvider>
        <BrowserRouter>
          <PreviewModeBar />
          <HostRouter />
        </BrowserRouter>
      </AuthProvider>
    </FeedbackProvider>
  );
}
