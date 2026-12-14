/**
 * Zero-Chrome Isolated Document & Receipt Print Engine.
 * Prints ONLY the target document/receipt DOM element inside a clean hidden iframe
 * so sidebars, navbars, action buttons, and background app screens are NEVER printed.
 */
export function printElementInIsolation(
  element: HTMLElement | null,
  options: {
    title?: string;
    pageSize?: 'A4' | '80mm';
  } = {}
): boolean {
  if (!element || typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  const pageSize = options.pageSize || 'A4';
  const docTitle = (options.title || 'Zill Bill Document').replace(/[<>]/g, '');

  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!iframeDoc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return false;
  }

  // Clone stylesheets from parent document so Tailwind utility classes render identically
  const styleNodes: string[] = [];
  document.querySelectorAll('link[rel="stylesheet"], style').forEach((node) => {
    styleNodes.push(node.outerHTML);
  });

  const cloned = element.cloneNode(true) as HTMLElement;
  // Strip any interactive/non-printable controls inside the cloned document
  cloned.querySelectorAll('.no-print, [data-no-print="true"]').forEach((el) => el.remove());

  const pageCss =
    pageSize === '80mm'
      ? `
        @page { size: 80mm auto; margin: 2mm; }
        html, body { width: 76mm; margin: 0 auto; padding: 0; background: #fff !important; color: #000 !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        * { box-shadow: none !important; }
      `
      : `
        @page { size: A4 portrait; margin: 12mm; }
        html, body { width: 100%; margin: 0; padding: 0; background: #fff !important; color: #0f172a !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        table { page-break-inside: auto; }
        tr { page-break-inside: avoid; page-break-after: auto; }
        thead { display: table-header-group; }
        .no-print { display: none !important; }
      `;

  iframeDoc.open();
  iframeDoc.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <base href="${window.location.origin}/" />
    <title>${docTitle}</title>
    ${styleNodes.join('\n')}
    <style>${pageCss}</style>
  </head>
  <body>
    <div id="zb-isolated-print-root"></div>
  </body>
</html>`);
  iframeDoc.close();

  const mount = iframeDoc.getElementById('zb-isolated-print-root');
  if (mount) {
    mount.appendChild(iframeDoc.importNode(cloned, true));
  }

  const triggerPrint = () => {
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      window.setTimeout(() => {
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }, 1000);
    }
  };

  // Wait for any embedded logos/images in the cloned document to load before printing
  const imgs = Array.from(iframeDoc.querySelectorAll('img'));
  if (imgs.length === 0) {
    window.setTimeout(triggerPrint, 120);
  } else {
    let remaining = imgs.length;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.setTimeout(triggerPrint, 120);
    };
    const onImgDone = () => {
      remaining -= 1;
      if (remaining <= 0) finish();
    };
    imgs.forEach((img) => {
      if (img.complete) {
        onImgDone();
      } else {
        img.addEventListener('load', onImgDone, { once: true });
        img.addEventListener('error', onImgDone, { once: true });
      }
    });
    // Fallback timer so print never hangs
    window.setTimeout(finish, 1500);
  }

  return true;
}
