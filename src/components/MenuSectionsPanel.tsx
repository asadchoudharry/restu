import React, { useEffect, useState } from 'react';
import type { MenuSection, SystemContextPayload } from '../types/rektrs.ts';
import { DEFAULT_MENU_SECTIONS, sectionId } from '../lib/menu-sections.ts';

export const MenuSectionsPanel: React.FC<{ ctx: SystemContextPayload; onRefresh: (n: SystemContextPayload) => void; notify: (m: string) => void }> = ({ ctx, onRefresh, notify }) => {
  const initial = (): MenuSection[] => (ctx.menuSections && ctx.menuSections.length ? ctx.menuSections : DEFAULT_MENU_SECTIONS.map((s) => ({ id: sectionId(s.name), ...s })));
  const [draft, setDraft] = useState<MenuSection[]>(initial);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDraft(initial()); }, [JSON.stringify(ctx.menuSections || [])]);
  const countFor = (name: string) => ctx.catalog.filter((c) => c.category.toLowerCase() === name.toLowerCase()).length;
  const save = async (sections: MenuSection[], renames: Array<{ from: string; to: string }> = []) => {
    setBusy(true);
    try {
      const res = await fetch('/api/v1/catalog/menu-sections', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sections, renames }) });
      const data = await res.json();
      if (!res.ok) { notify(data.message || 'Menu sections save failed'); return; }
      onRefresh(data); notify('Menu sections saved — POS, waiter, kiosk, QR and Excel updated');
    } finally { setBusy(false); }
  };
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
      <div>
        <h3 className="text-base font-bold text-slate-900">Menu Sections</h3>
        <p className="text-xs text-slate-500">Barbecue, Pakistani, Turkish, Italian, Continental ya apna section banayein. Section POS, waiter, kiosk, QR menu aur Excel import/export mein khud ayega. Rename par items bhi update honge; delete par items Uncategorised mein jayenge.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {draft.map((s, i) => (
          <div key={s.id} className={`flex items-center gap-1.5 border rounded-lg px-2 py-1.5 ${s.active ? 'border-slate-300 bg-white' : 'border-slate-200 bg-slate-50 opacity-60'}`}>
            <input value={s.name} onChange={(e) => setDraft(draft.map((d, j) => j === i ? { ...d, name: e.target.value } : d))} className="w-28 h-8 px-2 text-xs font-semibold border border-slate-200 rounded" aria-label="Section name" />
            <span className="text-[11px] text-slate-400">{countFor((ctx.menuSections || []).find((o) => o.id === s.id)?.name || s.name)} items</span>
            <button type="button" title="Move up" className="text-xs px-1 cursor-pointer" onClick={() => { if (!i) return; const n=[...draft]; [n[i-1],n[i]]=[n[i],n[i-1]]; setDraft(n.map((d,j)=>({...d,sortOrder:(j+1)*10}))); }}>↑</button>
            <button type="button" title="Move down" className="text-xs px-1 cursor-pointer" onClick={() => { if (i>=draft.length-1) return; const n=[...draft]; [n[i+1],n[i]]=[n[i],n[i+1]]; setDraft(n.map((d,j)=>({...d,sortOrder:(j+1)*10}))); }}>↓</button>
            <label className="text-[11px] flex items-center gap-1"><input type="checkbox" checked={s.active} onChange={(e)=>setDraft(draft.map((d,j)=>j===i?{...d,active:e.target.checked}:d))} />On</label>
            <button type="button" title="Delete section" className="text-xs text-red-600 px-1 cursor-pointer" onClick={() => setDraft(draft.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New section (e.g. Turkish)" className="h-10 px-3 border border-slate-300 rounded-lg text-sm" />
        <button type="button" className="h-10 px-4 bg-slate-900 text-white text-xs font-bold rounded-lg cursor-pointer" onClick={() => { const n=newName.trim(); if(!n) return; if(draft.some(d=>d.name.toLowerCase()===n.toLowerCase())){notify('Section already exists');return;} setDraft([...draft,{id:sectionId(n),name:n,sortOrder:(draft.length+1)*10,active:true}]); setNewName(''); }}>Add Section</button>
        <button type="button" disabled={busy} className="h-10 px-4 bg-emerald-600 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-40" onClick={() => {
          const renames = draft.flatMap((d) => { const old=(ctx.menuSections||[]).find(o=>o.id===d.id); return old && old.name!==d.name ? [{from:old.name,to:d.name}] : []; });
          save(draft.map((d,j)=>({...d,sortOrder:(j+1)*10})), renames);
        }}>Save Menu Sections</button>
      </div>
    </div>
  );
};
