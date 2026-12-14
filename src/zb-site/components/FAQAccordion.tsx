import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface FAQItem {
  question: string;
  answer: string;
}

interface FAQAccordionProps {
  items: FAQItem[];
  darkSurface?: boolean;
}

export function FAQAccordion({ items, darkSurface = false }: FAQAccordionProps) {
  const baseId = useId();
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <div
      className={`divide-y ${
        darkSurface ? 'divide-white/10 border-y border-white/10' : 'divide-[#101820]/10 border-y border-[#101820]/10'
      }`}
    >
      {items.map((item, idx) => {
        const isOpen = openIndex === idx;
        const panelId = `${baseId}-panel-${idx}`;
        const buttonId = `${baseId}-btn-${idx}`;

        return (
          <div key={item.question}>
            <h3>
              <button
                id={buttonId}
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpenIndex(isOpen ? null : idx)}
                className={`w-full py-5 flex items-start justify-between gap-4 text-left cursor-pointer transition-colors ${
                  darkSurface ? 'text-white hover:text-[#C8F546]' : 'text-[#101820] hover:text-[#101820]/80'
                }`}
              >
                <span className="text-base sm:text-lg font-semibold leading-snug">{item.question}</span>
                <ChevronDown
                  className={`w-5 h-5 shrink-0 mt-0.5 transition-transform duration-200 ${
                    isOpen ? 'rotate-180' : ''
                  } ${darkSurface ? 'text-slate-400' : 'text-[#64748B]'}`}
                  aria-hidden="true"
                />
              </button>
            </h3>
            <div
              id={panelId}
              role="region"
              aria-labelledby={buttonId}
              hidden={!isOpen}
              className="pb-5 pr-8"
            >
              <p
                className={`text-sm sm:text-base leading-relaxed ${
                  darkSurface ? 'text-slate-300' : 'text-[#475569]'
                }`}
              >
                {item.answer}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
