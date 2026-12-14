import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { ROUTE_MAP } from '@zb/data/routes';

interface BreadcrumbsProps {
  currentPath: string;
  darkSurface?: boolean;
}

export function Breadcrumbs({ currentPath, darkSurface = false }: BreadcrumbsProps) {
  const route = ROUTE_MAP[currentPath];
  if (!route || route.path === '/') return null;

  const chain: { label: string; path: string }[] = [];
  let cursor: typeof route | undefined = route;
  while (cursor) {
    chain.unshift({ label: cursor.breadcrumbLabel, path: cursor.path });
    cursor = cursor.parentPath ? ROUTE_MAP[cursor.parentPath] : undefined;
  }

  return (
    <nav aria-label="Breadcrumb" className="mb-6">
      <ol className="flex flex-wrap items-center gap-1.5 text-xs">
        {chain.map((item, idx) => {
          const isLast = idx === chain.length - 1;
          return (
            <li key={item.path} className="inline-flex items-center gap-1.5">
              {idx > 0 && (
                <ChevronRight
                  className={`w-3.5 h-3.5 ${darkSurface ? 'text-slate-500' : 'text-[#64748B]/70'}`}
                  aria-hidden="true"
                />
              )}
              {isLast ? (
                <span
                  aria-current="page"
                  className={darkSurface ? 'text-slate-200 font-medium' : 'text-[#101820] font-medium'}
                >
                  {item.label}
                </span>
              ) : (
                <Link
                  to={item.path}
                  className={
                    darkSurface
                      ? 'text-slate-400 hover:text-white transition-colors'
                      : 'text-[#64748B] hover:text-[#101820] transition-colors'
                  }
                >
                  {item.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
