import React, { useState } from 'react';
import { ArrowRight, ExternalLink, ShieldCheck, UserPlus, Users, X } from 'lucide-react';
import { BrandLogo } from './UiPrimitives';

export interface PreviewAuthModalProps {
  open: boolean;
  mode: 'login' | 'signup';
  busy: boolean;
  onClose: () => void;
  onSelectPersona: (persona: 'new_customer' | 'returning_customer' | 'master_admin', custom?: { email: string; name: string }) => Promise<void>;
  onOpenRealKeycloak: () => Promise<void>;
}

export function PreviewAuthModal({
  open,
  mode,
  busy,
  onClose,
  onSelectPersona,
  onOpenRealKeycloak,
}: PreviewAuthModalProps) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#101820]/65 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="zb-preview-auth-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#101820]/12 bg-white p-6 sm:p-7 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <BrandLogo variant="dark" className="h-7 w-auto mb-4" />
            <h2 id="zb-preview-auth-title" className="text-xl font-bold text-[#101820]">
              {mode === 'signup' ? 'Start Free Trial — Preview Auth Bridge' : 'Keycloak Sign-In — Preview Auth Bridge'}
            </h2>
            <p className="mt-1.5 text-sm text-[#64748B] leading-relaxed">
              In production on <span className="font-mono-tabular text-[#101820]">app.zillbill.com</span>, this button redirects straight to Keycloak PKCE S256. Because this preview host is running locally without <span className="font-mono-tabular text-[#101820]">ENGINE_URL</span>, choose a session below to execute the exact PKCE S256 callback exchange.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close sign-in bridge"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F7F8F3] hover:text-[#101820]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-6 space-y-3">
          {mode === 'signup' && (
            <div className="rounded-xl border border-[#101820]/12 bg-[#F7F8F3] p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="zb-prev-name" className="block text-xs font-semibold text-[#101820] mb-1">
                    Owner name (optional)
                  </label>
                  <input
                    id="zb-prev-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Tariq Mahmood"
                    className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3 text-sm text-[#101820]"
                  />
                </div>
                <div>
                  <label htmlFor="zb-prev-email" className="block text-xs font-semibold text-[#101820] mb-1">
                    Work email (optional)
                  </label>
                  <input
                    id="zb-prev-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@restaurant.pk"
                    className="w-full min-h-[44px] rounded-lg border border-[#101820]/15 bg-white px-3 text-sm text-[#101820]"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => onSelectPersona('new_customer', { email, name })}
                className="w-full min-h-[44px] inline-flex items-center justify-between px-4 py-2.5 rounded-lg bg-[#C8F546] text-[#101820] text-sm font-semibold hover:bg-[#B8E635] transition-colors disabled:opacity-60"
              >
                <span className="inline-flex items-center gap-2">
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  Continue as New Trial Account → Onboarding
                </span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          {mode === 'login' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onSelectPersona('new_customer')}
              className="w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl border border-[#101820]/12 bg-white px-4 py-3 text-left hover:bg-[#F7F8F3] transition-colors disabled:opacity-60"
            >
              <div className="flex items-center gap-3">
                <UserPlus className="h-4 w-4 text-[#101820] shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-sm font-semibold text-[#101820]">New Customer (First-Time)</div>
                  <div className="text-xs text-[#64748B]">Completes PKCE callback and opens Onboarding Wizard</div>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-[#64748B] shrink-0" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => onSelectPersona('returning_customer')}
            className="w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl border border-[#101820]/12 bg-white px-4 py-3 text-left hover:bg-[#F7F8F3] transition-colors disabled:opacity-60"
          >
            <div className="flex items-center gap-3">
              <Users className="h-4 w-4 text-[#101820] shrink-0" aria-hidden="true" />
              <div>
                <div className="text-sm font-semibold text-[#101820]">Returning Customer (Sample Copper Bistro)</div>
                <div className="text-xs text-[#64748B]">Skips onboarding and opens Customer Dashboard + App Launcher</div>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-[#64748B] shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => onSelectPersona('master_admin')}
            className="w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl border border-[#101820] bg-[#101820] px-4 py-3 text-left text-[#F7F8F3] hover:bg-[#192430] transition-colors disabled:opacity-60"
          >
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-4 w-4 text-[#C8F546] shrink-0" aria-hidden="true" />
              <div>
                <div className="text-sm font-semibold text-[#F7F8F3]">Master Admin Session</div>
                <div className="text-xs text-[#F7F8F3]/70">Full access to Super Admin Console (/admin)</div>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 text-[#C8F546] shrink-0" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 pt-4 border-t border-[#101820]/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-[#64748B]">
            No social logins or local password forms — Keycloak OIDC PKCE S256 only.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={onOpenRealKeycloak}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#101820] underline underline-offset-4 hover:text-[#64748B] whitespace-nowrap"
          >
            Go to live Keycloak
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
