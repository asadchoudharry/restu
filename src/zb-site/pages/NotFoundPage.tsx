import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

export default function NotFoundPage() {
  return (
    <section className="py-24 lg:py-32 bg-[#F7F8F3]">
      <div className="zb-container max-w-2xl text-center space-y-6">
        <p className="font-mono-tabular text-xs font-semibold text-[#64748B]">404 · Route Not Found</p>
        <h1 className="text-page-display text-[#101820]">This page does not exist on Zill Bill.</h1>
        <p className="text-base text-[#475569] leading-relaxed">
          The page you are looking for may have moved or been renamed. Explore our product and platform pages below.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            to="/"
            className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-[#C8F546] hover:bg-[#D4FA63] rounded-lg border border-[#101820]/15 transition-colors"
          >
            <span>Return to Homepage</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
          <Link
            to="/products"
            className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
          >
            <span>Explore Products</span>
          </Link>
          <Link
            to="/book-demo"
            className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-[#101820] bg-white hover:bg-[#EFF1E9] rounded-lg border border-[#101820]/15 transition-colors"
          >
            <span>Book a Demo</span>
          </Link>
        </div>
      </div>
    </section>
  );
}
