import test from 'node:test';
import assert from 'node:assert/strict';
import { addMenuSectionIfMissing, ensureMenuSections, sectionTabNames } from '../src/lib/menu-sections.ts';
import { buildExcelWorkbookBuffer, TEMPLATE_CATALOG } from '../server/services/excel-template-builder.ts';
import { validateWorkbookBuffer } from '../server/routes/bulk-import.ts';
import ExcelJS from 'exceljs';

const item=(name:string,category:string)=>({id:name,name,category,pricePaisa:10000,prepMinutes:5,station:'Grill',barcode:'1',soldOut86:false,modifierGroups:[],recipe:[]}) as never;

test('default sections include Barbecue Turkish Italian Pakistani Continental',()=>{
  const db={catalog:[item('Zinger','Burgers')]} as never;
  const names=ensureMenuSections(db).map(s=>s.name);
  for(const n of ['Barbecue','Pakistani','Turkish','Italian','Continental','Burgers','BBQ']) assert.ok(names.includes(n),n);
});
test('new category auto-creates section and tab appears ordered',()=>{
  const db={catalog:[item('Adana Kebab','Turkish'),item('Zinger','Burgers')]} as never;
  ensureMenuSections(db);
  assert.equal(addMenuSectionIfMissing(db,'Lebanese'),'Lebanese');
  const tabs=sectionTabNames((db as never as {catalog:never[]}).catalog,(db as never as {menuSections:never[]}).menuSections,{onlyWithItems:true});
  assert.ok(tabs.indexOf('Turkish')<tabs.indexOf('Burgers'));
});
test('excel catalog has menu sections sheet before menu items and export contains it',async()=>{
  const keys=TEMPLATE_CATALOG.map(t=>t.key);
  assert.ok(keys.indexOf('menu_sections')<keys.indexOf('menu_items'));
  const db={branchName:'Main',catalog:[item('Adana','Turkish')],ingredients:[],subRecipes:[],tables:[]} as never;
  const {buffer}=await buildExcelWorkbookBuffer({key:'menu_sections',mode:'export_live',db,tenantSlug:'demo'});
  const wb=new ExcelJS.Workbook(); await wb.xlsx.load(buffer as never);
  assert.ok(wb.getWorksheet('04A_Menu_Sections'));
  const vals:string[]=[]; wb.getWorksheet('04A_Menu_Sections')!.eachRow(r=>vals.push(String(r.getCell(1).value||'')));
  assert.ok(vals.includes('Turkish'));
});
test('excel import validation accepts new section + item in that section',async()=>{
  const wb=new ExcelJS.Workbook();
  const ws=wb.addWorksheet('04A_Menu_Sections'); ws.addRow(['section_name','urdu_name','sort_order','default_station','active']); ws.addRow(['Lebanese','',15,'Grill','YES']);
  const mi=wb.addWorksheet('04_Menu_Items_Master'); mi.addRow(['item_code','item_name','urdu_name','category','base_price_pkr','happy_hour_price_pkr','kds_station','prep_minutes','barcode_ean','allergens','delivery_packaging_ing','is_quick_key','sold_out_86','menu_dropdown_label']);
  mi.addRow(['SKU-900','Hummus Plate','','Lebanese',850,0,'Grill',8,'','','','NO','NO','']);
  const buffer=Buffer.from(await wb.xlsx.writeBuffer());
  const db={branchName:'Main',catalog:[],ingredients:[],subRecipes:[],tables:[],menuSections:[]} as never;
  const v=await validateWorkbookBuffer({buffer,fileName:'x.xlsx',tenantId:'demo',db});
  assert.equal(v.errors.length,0,JSON.stringify(v.errors));
});
