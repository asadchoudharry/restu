import * as THREE from 'three';

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  renderer: THREE.WebGLRenderer
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;
  return tex;
}

/**
 * High-contrast Daylight Zill Bill Counter POS screen texture (1024x640)
 */
export function createPosScreenTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const W = 1024;
  const H = 640;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Daylight base
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, W, H);

  // Top Midnight header bar
  ctx.fillStyle = '#101820';
  ctx.fillRect(0, 0, W, 56);

  // Zill Bill Lime mark + wordmark
  roundRect(ctx, 20, 14, 28, 28, 7);
  ctx.fillStyle = '#C8F546';
  ctx.fill();
  ctx.fillStyle = '#101820';
  ctx.font = '800 15px sans-serif';
  ctx.fillText('ZB', 24, 33);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 18px sans-serif';
  ctx.fillText('Zill Bill POS', 60, 34);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 13px monospace';
  ctx.fillText('SHIFT #14  ·  MAIN COUNTER  ·  DINE-IN T-08', 220, 33);

  roundRect(ctx, W - 165, 14, 145, 28, 6);
  ctx.fillStyle = '#059669';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 12px sans-serif';
  ctx.fillText('EDGE SYNC READY', W - 150, 32);

  // Left category tabs
  const cats = ['Signature', 'Grill & BBQ', 'Burgers', 'Sides', 'Beverages', 'Combos'];
  cats.forEach((cat, idx) => {
    const cx = 20 + idx * 104;
    roundRect(ctx, cx, 72, 96, 36, 8);
    ctx.fillStyle = idx === 1 ? '#101820' : '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = 'rgba(16,24,32,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = idx === 1 ? '#C8F546' : '#334155';
    ctx.font = '600 13px sans-serif';
    ctx.fillText(cat, cx + 14, 95);
  });

  // Product tile grid (3x3)
  const items = [
    { name: 'Charcoal Zinger', price: 'PKR 890', tag: 'Grill', accent: '#059669' },
    { name: 'Smoky Tikka Platter', price: 'PKR 1,450', tag: 'Tandoor', accent: '#101820' },
    { name: 'Double Smash', price: 'PKR 1,180', tag: 'Grill', accent: '#059669' },
    { name: 'Masala Fries', price: 'PKR 420', tag: 'Fryer', accent: '#D97706' },
    { name: 'Garlic Naan', price: 'PKR 140', tag: 'Tandoor', accent: '#101820' },
    { name: 'Mint Margarita', price: 'PKR 360', tag: 'Bar', accent: '#0284C7' },
    { name: 'Malai Boti Roll', price: 'PKR 680', tag: 'Grill', accent: '#059669' },
    { name: 'Loaded Nachos', price: 'PKR 790', tag: 'Fryer', accent: '#D97706' },
    { name: 'Family Platter', price: 'PKR 3,650', tag: 'Combo', accent: '#059669' },
  ];

  items.forEach((item, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = 20 + col * 208;
    const y = 124 + row * 160;

    roundRect(ctx, x, y, 196, 146, 12);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = i === 0 ? '#059669' : 'rgba(16,24,32,0.1)';
    ctx.lineWidth = i === 0 ? 2.5 : 1;
    ctx.stroke();

    // Accent top bar
    roundRect(ctx, x + 14, y + 14, 48, 6, 3);
    ctx.fillStyle = item.accent;
    ctx.fill();

    ctx.fillStyle = '#64748B';
    ctx.font = '600 11px sans-serif';
    ctx.fillText(item.tag.toUpperCase(), x + 14, y + 40);

    ctx.fillStyle = '#101820';
    ctx.font = '700 16px sans-serif';
    ctx.fillText(item.name, x + 14, y + 72);

    ctx.fillStyle = '#059669';
    ctx.font = '700 15px monospace';
    ctx.fillText(item.price, x + 14, y + 122);
  });

  // Right Order Cart Panel
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(656, 56, 368, H - 56);
  ctx.strokeStyle = 'rgba(16,24,32,0.1)';
  ctx.beginPath();
  ctx.moveTo(656, 56);
  ctx.lineTo(656, H);
  ctx.stroke();

  ctx.fillStyle = '#101820';
  ctx.font = '700 19px sans-serif';
  ctx.fillText('Order #1042 · Table 08', 680, 96);

  ctx.fillStyle = '#64748B';
  ctx.font = '500 13px sans-serif';
  ctx.fillText('4 Guests  ·  Dine-In  ·  Course 1 Fired', 680, 120);

  const lines = [
    { qty: '2×', name: 'Charcoal Zinger', mod: 'Extra Spicy · No Onion', price: '1,780' },
    { qty: '1×', name: 'Smoky Tikka Platter', mod: 'Mint Raita · Garlic Naan', price: '1,450' },
    { qty: '1×', name: 'Masala Fries', mod: 'Auto-Fire -6m Sync', price: '420' },
    { qty: '2×', name: 'Mint Margarita', mod: 'Less Sugar', price: '720' },
  ];

  lines.forEach((ln, idx) => {
    const y = 152 + idx * 72;
    ctx.fillStyle = '#059669';
    ctx.font = '700 15px monospace';
    ctx.fillText(ln.qty, 680, y + 18);

    ctx.fillStyle = '#101820';
    ctx.font = '700 15px sans-serif';
    ctx.fillText(ln.name, 714, y + 18);

    ctx.fillStyle = '#64748B';
    ctx.font = '500 12px sans-serif';
    ctx.fillText(ln.mod, 714, y + 38);

    ctx.fillStyle = '#101820';
    ctx.font = '600 15px monospace';
    ctx.fillText(ln.price, 938, y + 18);

    ctx.strokeStyle = 'rgba(16,24,32,0.08)';
    ctx.beginPath();
    ctx.moveTo(680, y + 54);
    ctx.lineTo(1000, y + 54);
    ctx.stroke();
  });

  // Totals block
  ctx.fillStyle = '#475569';
  ctx.font = '500 14px sans-serif';
  ctx.fillText('Subtotal', 680, 466);
  ctx.fillText('Tax (8% Digital / 16% Cash)', 680, 492);
  ctx.font = '600 14px monospace';
  ctx.fillText('PKR 4,370', 918, 466);
  ctx.fillText('PKR   350', 918, 492);

  ctx.fillStyle = '#101820';
  ctx.font = '800 22px sans-serif';
  ctx.fillText('Total', 680, 536);
  ctx.font = '800 22px monospace';
  ctx.fillText('PKR 4,720', 886, 536);

  // Settle CTA button
  roundRect(ctx, 680, 560, 320, 54, 10);
  ctx.fillStyle = '#059669';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 17px sans-serif';
  ctx.fillText('Settle & Fire Receipt  →', 748, 593);

  return finalizeTexture(canvas, renderer);
}

/**
 * Dark-Slate High-Contrast Kitchen Display System (KDS) screen texture (1024x576)
 */
export function createKdsScreenTexture(
  renderer: THREE.WebGLRenderer,
  stationLabel = 'ALL STATIONS · LIVE PASS'
): THREE.CanvasTexture {
  const W = 1024;
  const H = 576;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0B1120';
  ctx.fillRect(0, 0, W, H);

  // Top bar
  ctx.fillStyle = '#131D31';
  ctx.fillRect(0, 0, W, 54);

  ctx.fillStyle = '#C8F546';
  ctx.font = '800 17px sans-serif';
  ctx.fillText('ZILL BILL KITCHEN', 22, 33);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 13px monospace';
  ctx.fillText(stationLabel, 210, 33);

  ctx.fillStyle = '#10B981';
  ctx.font = '700 13px monospace';
  ctx.fillText('ALL-DAY:  14 ZINGERS  ·  9 TIKKA  ·  18 FRIES', W - 405, 33);

  // 4 KDS Ticket Cards
  const tickets = [
    {
      id: '#1042',
      table: 'TABLE 08 · DINE-IN',
      time: '04:18',
      headerBg: '#059669',
      items: ['2× Charcoal Zinger', '  TEZ MIRCH · NO ONION', '1× Smoky Tikka', '1× Masala Fries (SYNC)'],
    },
    {
      id: '#1043',
      table: 'DELIVERY · RIDER #4',
      time: '08:42',
      headerBg: '#D97706',
      items: ['3× Double Smash', '  EXTRA CHEESE', '2× Loaded Nachos', '3× Mint Margarita'],
    },
    {
      id: '#1044',
      table: 'TABLE 03 · VIP',
      time: '02:05',
      headerBg: '#059669',
      items: ['1× Family Platter', '4× Garlic Naan', '  BUTTER GLAZE', '2× Mint Raita'],
    },
    {
      id: '#1045',
      table: 'COUNTER TAKEAWAY',
      time: '11:14',
      headerBg: '#DC2626',
      items: ['2× Malai Boti Roll', '  PARATHA CRISP', '1× Masala Fries', '1× Cola Zero'],
    },
  ];

  tickets.forEach((tk, idx) => {
    const x = 22 + idx * 248;
    const y = 76;
    const w = 232;
    const h = 472;

    roundRect(ctx, x, y, w, h, 12);
    ctx.fillStyle = '#141E33';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Ticket colored header
    roundRect(ctx, x, y, w, 66, 12);
    ctx.fillStyle = tk.headerBg;
    ctx.fill();
    ctx.fillRect(x, y + 44, w, 22);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 22px monospace';
    ctx.fillText(tk.id, x + 14, y + 32);

    ctx.font = '700 18px monospace';
    ctx.fillText(tk.time, x + w - 72, y + 32);

    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = '600 11px sans-serif';
    ctx.fillText(tk.table, x + 14, y + 54);

    // Ticket items (no prices!)
    tk.items.forEach((line, lIdx) => {
      const ly = y + 104 + lIdx * 48;
      const isMod = line.startsWith('  ');
      ctx.fillStyle = isMod ? '#C8F546' : '#F8FAFC';
      ctx.font = isMod ? '700 13px monospace' : '700 16px sans-serif';
      ctx.fillText(line.trim(), x + (isMod ? 22 : 14), ly);
    });

    // Bump button
    roundRect(ctx, x + 14, y + h - 56, w - 28, 40, 8);
    ctx.fillStyle = idx === 0 ? '#C8F546' : 'rgba(255,255,255,0.08)';
    ctx.fill();
    ctx.fillStyle = idx === 0 ? '#101820' : '#E2E8F0';
    ctx.font = '700 13px sans-serif';
    ctx.fillText(idx === 0 ? 'BUMP READY ✓' : 'START PREP', x + 56, y + h - 31);
  });

  return finalizeTexture(canvas, renderer);
}

/**
 * Handheld Mobile Waiter / Owner Pulse screen texture (360x720)
 */
export function createWaiterPhoneTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const W = 360;
  const H = 720;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#101820';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#C8F546';
  ctx.font = '800 18px sans-serif';
  ctx.fillText('Zill Bill Connect', 24, 54);
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 13px sans-serif';
  ctx.fillText('Live Dining Floor · 12 Tables', 24, 78);

  const tables = [
    { id: 'T-01', status: 'Seated', amt: 'PKR 2,400', color: '#059669' },
    { id: 'T-02', status: 'Open', amt: 'Available', color: '#334155' },
    { id: 'T-04', status: 'Course 2', amt: 'PKR 5,850', color: '#D97706' },
    { id: 'T-08', status: 'Food Ready', amt: 'PKR 4,720', color: '#C8F546' },
    { id: 'T-09', status: 'Check Split', amt: 'PKR 6,120', color: '#0284C7' },
    { id: 'T-12', status: 'Seated', amt: 'PKR 1,980', color: '#059669' },
  ];

  tables.forEach((t, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = 22 + col * 164;
    const y = 108 + row * 142;

    roundRect(ctx, x, y, 152, 128, 16);
    ctx.fillStyle = '#17222D';
    ctx.fill();
    ctx.strokeStyle = t.id === 'T-08' ? '#C8F546' : 'rgba(255,255,255,0.1)';
    ctx.lineWidth = t.id === 'T-08' ? 2.5 : 1;
    ctx.stroke();

    ctx.fillStyle = t.color;
    roundRect(ctx, x + 14, y + 14, 34, 6, 3);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 22px monospace';
    ctx.fillText(t.id, x + 14, y + 54);

    ctx.fillStyle = t.id === 'T-08' ? '#C8F546' : '#CBD5E1';
    ctx.font = '600 13px sans-serif';
    ctx.fillText(t.status, x + 14, y + 80);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 12px monospace';
    ctx.fillText(t.amt, x + 14, y + 108);
  });

  // Food Ready Notification Card
  roundRect(ctx, 22, 550, 316, 134, 18);
  ctx.fillStyle = '#C8F546';
  ctx.fill();
  ctx.fillStyle = '#101820';
  ctx.font = '800 15px sans-serif';
  ctx.fillText('PASS READY · ORDER #1042', 40, 588);
  ctx.font = '600 14px sans-serif';
  ctx.fillText('Table 08 · 2× Zinger + Fries', 40, 616);
  ctx.font = '700 13px monospace';
  ctx.fillText('BUMPED BY EXPO · PICK UP NOW', 40, 654);

  return finalizeTexture(canvas, renderer);
}

/**
 * 80mm Thermal Receipt paper strip texture (256x512)
 */
export function createThermalReceiptTexture(renderer: THREE.WebGLRenderer): THREE.CanvasTexture {
  const W = 256;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FAFBF7';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#101820';
  ctx.font = '800 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('ZILL BILL', W / 2, 42);

  ctx.font = '600 11px monospace';
  ctx.fillStyle = '#475569';
  ctx.fillText('GULBERG III · LAHORE', W / 2, 62);
  ctx.fillText('ORDER #1042 · TABLE 08', W / 2, 82);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#101820';
  ctx.fillText('------------------------------', 18, 108);
  ctx.font = '600 12px monospace';
  ctx.fillText('2x Charcoal Zinger      1,780', 20, 134);
  ctx.fillText('1x Tikka Platter        1,450', 20, 158);
  ctx.fillText('1x Masala Fries           420', 20, 182);
  ctx.fillText('2x Mint Margarita         720', 20, 206);
  ctx.fillText('------------------------------', 18, 230);
  ctx.fillText('SUBTOTAL                4,370', 20, 256);
  ctx.fillText('FISCAL TAX (8%)           350', 20, 278);
  ctx.font = '800 14px monospace';
  ctx.fillText('TOTAL PAID          PKR 4,720', 20, 310);

  // Stylized fiscal QR matrix
  const qrX = 86;
  const qrY = 340;
  const cell = 7;
  ctx.fillStyle = '#101820';
  for (let r = 0; r < 12; r++) {
    for (let c = 0; c < 12; c++) {
      const corner =
        (r < 3 && c < 3) || (r < 3 && c > 8) || (r > 8 && c < 3);
      if (corner || ((r * 7 + c * 13 + r * c) % 3 === 0)) {
        ctx.fillRect(qrX + c * cell, qrY + r * cell, cell - 1, cell - 1);
      }
    }
  }

  ctx.textAlign = 'center';
  ctx.font = '600 10px monospace';
  ctx.fillStyle = '#64748B';
  ctx.fillText('VERIFIED FISCAL INVOICE', W / 2, 452);
  ctx.fillText('POWERED BY ZILL BILL', W / 2, 472);

  return finalizeTexture(canvas, renderer);
}
