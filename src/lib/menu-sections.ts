import type { MenuItem, MenuSection } from '../types/rektrs.ts';

export const DEFAULT_MENU_SECTIONS: Array<Omit<MenuSection,'id'>> = [
  { name: 'Barbecue', sortOrder: 10, active: true, station: 'BBQ' },
  { name: 'Pakistani', sortOrder: 20, active: true, station: 'Karahi' },
  { name: 'Turkish', sortOrder: 30, active: true, station: 'BBQ' },
  { name: 'Italian', sortOrder: 40, active: true, station: 'Continental' },
  { name: 'Continental', sortOrder: 50, active: true, station: 'Continental' },
  { name: 'Burgers', sortOrder: 60, active: true, station: 'Fast Food' },
  { name: 'BBQ', sortOrder: 70, active: true, station: 'BBQ' },
  { name: 'Karahi', sortOrder: 80, active: true, station: 'Karahi' },
  { name: 'Chinese', sortOrder: 90, active: true, station: 'Chinese' },
  { name: 'Rice & Biryani', sortOrder: 100, active: true, station: 'Rice & Biryani' },
  { name: 'Soups', sortOrder: 110, active: true, station: 'Soup' },
  { name: 'Salads & Raita', sortOrder: 120, active: true, station: 'Salad & Raita' },
  { name: 'Deals', sortOrder: 130, active: true, station: 'Fast Food' },
  { name: 'Sides', sortOrder: 140, active: true, station: 'Fryer' },
  { name: 'Drinks', sortOrder: 150, active: true, station: 'Drinks' },
  { name: 'Desserts', sortOrder: 160, active: true, station: 'Dessert' },
];
/** Category -> kitchen station, from the real menu structure. */
export const CATEGORY_STATION: Record<string, MenuItem['station']> = {
  'Appetizers': 'Fryer', 'BBQ & Grilled Items': 'BBQ', 'Beverages': 'Drinks',
  'Burgers & Sandwiches': 'Fast Food', "Chef's Specials": 'Karahi',
  'Chicken Karahi': 'Karahi', 'Chinese Cuisine': 'Chinese',
  'Chinese Rice & Biryani': 'Rice & Biryani', 'Dry & Fry': 'Fryer',
  'Mutton Handi': 'Karahi', 'Mutton Karahi': 'Karahi', 'Noodles': 'Chinese',
  'Pakistani Handi': 'Karahi', 'Pasta': 'Continental', 'Salads & Raita': 'Salad & Raita',
  'Soups': 'Soup', 'Steaks': 'Grill', 'Tandoor & Breads': 'Tandoor', 'Turkish BBQ': 'BBQ',
};
export function stationForCategory(category: string): MenuItem['station'] | undefined {
  return CATEGORY_STATION[normalizeSectionName(category)];
}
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
