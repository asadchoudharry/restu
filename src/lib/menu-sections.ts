import type { MenuItem, MenuSection } from '../types/rektrs.ts';

export const DEFAULT_MENU_SECTIONS: Array<Omit<MenuSection,'id'>> = [
  { name: 'Barbecue', sortOrder: 10, active: true, station: 'Grill' },
  { name: 'Pakistani', sortOrder: 20, active: true, station: 'Karahi' },
  { name: 'Turkish', sortOrder: 30, active: true, station: 'Grill' },
  { name: 'Italian', sortOrder: 40, active: true, station: 'Fryer' },
  { name: 'Continental', sortOrder: 50, active: true, station: 'Grill' },
  { name: 'Burgers', sortOrder: 60, active: true, station: 'Fryer' },
  { name: 'BBQ', sortOrder: 70, active: true, station: 'Grill' },
  { name: 'Karahi', sortOrder: 80, active: true, station: 'Karahi' },
  { name: 'Deals', sortOrder: 90, active: true, station: 'Fryer' },
  { name: 'Sides', sortOrder: 100, active: true, station: 'Fryer' },
  { name: 'Drinks', sortOrder: 110, active: true, station: 'Drinks' },
];
export const sectionId = (name:string)=>'sec-'+name.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
export function normalizeSectionName(v:unknown):string{return String(v??'').trim().replace(/\s+/g,' ').slice(0,60);}
export function ensureMenuSections(db:{catalog:MenuItem[];menuSections?:MenuSection[]}):MenuSection[]{
  if(!Array.isArray(db.menuSections)||db.menuSections.length===0){
    db.menuSections=DEFAULT_MENU_SECTIONS.map(s=>({id:sectionId(s.name),...s}));
  }
  const seen=new Set(db.menuSections.map(s=>s.name.toLowerCase()));
  for(const item of db.catalog||[]){
    const name=normalizeSectionName(item.category)||'Uncategorised';
    item.category=name;
    if(!seen.has(name.toLowerCase())){seen.add(name.toLowerCase());db.menuSections.push({id:sectionId(name),name,sortOrder:(db.menuSections.length+1)*10,active:true});}
  }
  db.menuSections.sort((a,b)=>(a.sortOrder??999)-(b.sortOrder??999)||a.name.localeCompare(b.name));
  return db.menuSections;
}
export function addMenuSectionIfMissing(db:{catalog:MenuItem[];menuSections?:MenuSection[]},name:string){
  const clean=normalizeSectionName(name)||'Uncategorised'; ensureMenuSections(db);
  if(!db.menuSections!.some(s=>s.name.toLowerCase()===clean.toLowerCase()))
    db.menuSections!.push({id:sectionId(clean),name:clean,sortOrder:(db.menuSections!.length+1)*10,active:true});
  return clean;
}
/** Ordered active section names that actually have items (tabs), plus master order. */
export function sectionTabNames(catalog:MenuItem[],sections?:MenuSection[],opts:{onlyWithItems?:boolean}={}):string[]{
  const withItems=new Set((catalog||[]).map(c=>normalizeSectionName(c.category)).filter(Boolean));
  const ordered=[...(sections||[])].filter(s=>s.active!==false).sort((a,b)=>(a.sortOrder??999)-(b.sortOrder??999)).map(s=>s.name);
  const out:string[]=[];
  for(const n of ordered){ if((!opts.onlyWithItems||withItems.has(n))&&!out.includes(n))out.push(n); }
  for(const n of withItems){ if(!out.some(o=>o.toLowerCase()===n.toLowerCase()))out.push(n); }
  return out;
}
