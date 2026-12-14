import { useState } from 'react';
import { Monitor } from 'lucide-react';
import { PRODUCT_ASSETS } from '@zb/data/assets';

interface ProductVisualProps {
  assetId: string;
  priority?: boolean;
  darkSurface?: boolean;
  frame?: 'none' | 'editorial' | 'screen' | 'mobile';
  showCaption?: boolean;
  customCaption?: string;
  className?: string;
  imgClassName?: string;
}

export function ProductVisual({
  assetId,
  priority = false,
  darkSurface = false,
  frame = 'none',
  showCaption = false,
  customCaption,
  className = '',
  imgClassName = '',
}: ProductVisualProps) {
  const [failed, setFailed] = useState(false);
  const asset = PRODUCT_ASSETS[assetId] ?? PRODUCT_ASSETS.J01;

  const aspectRatio = `${asset.width} / ${asset.height}`;

  const frameClasses =
    frame === 'editorial'
      ? darkSurface
        ? 'rounded-2xl bg-[#17222D] border border-white/10 p-4 sm:p-6 lg:p-8'
        : 'rounded-2xl bg-[#FFFFFF] border border-[#101820]/10 p-4 sm:p-6 lg:p-8'
      : frame === 'screen'
        ? darkSurface
          ? 'rounded-xl bg-[#0B1120] border border-white/12 overflow-hidden shadow-[0_24px_54px_rgba(0,0,0,0.4)]'
          : 'rounded-xl bg-white border border-[#101820]/12 overflow-hidden shadow-[0_18px_40px_rgba(16,24,32,0.08)]'
        : frame === 'mobile'
          ? darkSurface
            ? 'rounded-[2rem] bg-[#101820] border-[6px] border-[#243342] overflow-hidden shadow-[0_24px_48px_rgba(0,0,0,0.45)] max-w-[280px] mx-auto'
            : 'rounded-[2rem] bg-white border-[6px] border-[#101820] overflow-hidden shadow-[0_20px_42px_rgba(16,24,32,0.14)] max-w-[280px] mx-auto'
          : '';

  const shadowClass =
    frame === 'none'
      ? darkSurface
        ? 'zb-device-shadow-dark'
        : 'zb-device-shadow'
      : '';

  return (
    <figure className={`m-0 ${className}`}>
      <div className={`relative w-full ${frameClasses}`} style={{ aspectRatio }}>
        {!failed ? (
          <img
            src={asset.src}
            alt={asset.alt}
            width={asset.width}
            height={asset.height}
            loading={priority ? 'eager' : 'lazy'}
            decoding={priority ? 'sync' : 'async'}
            fetchPriority={priority ? 'high' : 'auto'}
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className={`w-full h-full object-contain select-none ${shadowClass} ${imgClassName}`}
          />
        ) : (
          <div
            className={`w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center rounded-xl ${
              darkSurface
                ? 'bg-[#17222D] text-white/80 border border-white/10'
                : 'bg-[#EFF1E9] text-[#101820]/80 border border-[#101820]/10'
            }`}
          >
            <Monitor className="w-8 h-8 opacity-60" aria-hidden="true" />
            <p className="text-sm font-medium">{asset.caption}</p>
          </div>
        )}
      </div>
      {showCaption && (
        <figcaption
          className={`mt-3 text-xs leading-relaxed ${
            darkSurface ? 'text-slate-400' : 'text-[#64748B]'
          }`}
        >
          <span>{customCaption ?? asset.caption}</span>
        </figcaption>
      )}
    </figure>
  );
}
