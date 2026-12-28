'use strict';
const historyMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const xEsc = value => String(value).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
function columnName(n) {
 let s='';
 while(n>0){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26)}
 return s;
}
function historySheet(data, persons) {
 const last=[...data.bills,...data.payments].reduce((end,item)=>item.m>end?item.m:end,start);
 const months=[];
 for(let [y,m]=start.split('-').map(Number);;){
  const key=y+'-'+String(m).padStart(2,'0'); months.push(key);
  if(key===last)break;
  if(months.length>=16383)throw Error('Historia przekracza limit kolumn Excela.');
  if(++m>12){m=1;y++}
 }
 const monthly=new Map(months.map(m=>[m,{cost:new Map(),paid:[0,0,0],transfer:[0,0,0]}]));
 const labels=new Map(cats.map((c,i)=>[String(i),c]));
 for(const bill of data.bills){
  const key=bill.c===10 && bill.desc?'10/'+bill.desc:String(bill.c);
  if(!labels.has(key))labels.set(key,'INNE dom · '+bill.desc);
  const rec=monthly.get(bill.m), d=detail(data,bill);
  const row=rec.cost.get(key)??[0,0,0,0];
  row[0]+=bill.amount;
  d.shares.forEach((v,i)=>row[i+1]+=v);
  rec.cost.set(key,row);rec.paid[d.payer]+=bill.amount;
 }
 for(const p of data.payments){
  const transfers=monthly.get(p.m).transfer;
  transfers[p.person]+=p.amount;transfers[1]-=p.amount;
 }
 const keys=[...labels.keys()].filter(k=>k!=='10'||[...monthly.values()].some(r=>r.cost.has(k)));
 const rows=[];
 function section(title,i){
  const total=i===null;
  const header=rows.length+1;
  rows.push('<row r="'+header+'" ht="24" customHeight="1">'+[title,...months].map((v,j)=>'<c r="'+columnName(j+1)+header+'" s="1" t="inlineStr"><is><t>'+xEsc(v)+'</t></is></c>').join('')+'</row>');
  function line(label,values,bold=false,formula){
   const r=rows.length+1;
   let xml='<c r="A'+r+'" s="'+(bold?4:0)+'" t="inlineStr"><is><t>'+xEsc(label)+'</t></is></c>';
   values.forEach((v,j)=>{const col=columnName(j+2);xml+='<c r="'+col+r+'" s="'+(bold?3:2)+'">'+(formula?'<f>'+formula(col,j)+'</f>':'')+'<v>'+v/100+'</v></c>'});
   rows.push('<row r="'+r+'">'+xml+'</row>');return r;
  }
  const totals=months.map(()=>0);
  for(const key of keys){
   const values=months.map((m,j)=>{const a=monthly.get(m).cost.get(key);if(!a)return 0;const n=a[total?0:i+1];totals[j]+=n;return n});
   line(labels.get(key),values);
  }
  const sum=line(total?'Suma kosztów Domu':'Suma udziałów',totals,true,col=>'SUM('+col+(header+1)+':'+col+(header+keys.length)+')');
  if(!total){
   const paid=months.map(m=>monthly.get(m).paid[i]),transfers=months.map(m=>monthly.get(m).transfer[i]);
   const p=line('Opłacone dostawcom',paid);
   const t=line(i===1?'Zwroty wypłacone minus wpłaty otrzymane':'Wpłaty do rozliczającego minus zwroty',transfers);
   let running=0;
   const ends=totals.map((v,j)=>running+=v-paid[j]-transfers[j]);
   const opening=line('Saldo początkowe',ends.map((_,j)=>j?ends[j-1]:0),false,(col,j)=>j?columnName(j+1)+(t+2):'0');
   line('Saldo końcowe (+ do wpłaty, − do odbioru)',ends,true,col=>col+opening+'+'+col+sum+'-'+col+p+'-'+col+t);
  }
  rows.push('<row r="'+(rows.length+1)+'"/>');
 }
 section('Dom · koszty łączne (zł)',null);
 for(const i of persons)section(people[i]+' · rozliczenie (zł)',i);
 return '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="48" customWidth="1"/><col min="2" max="'+(months.length+1)+'" width="15" customWidth="1"/></cols><sheetData>'+rows.join('')+'</sheetData></worksheet>';
}
async function historyWorkbook(data, persons, sheet = historySheet, title = 'Historia Domu') {
 const files=new Map();
 const ns='http://schemas.openxmlformats.org/';
 const office=ns+'officeDocument/2006/relationships';
 const main=ns+'spreadsheetml/2006/main';
 const rels=entries=>'<Relationships xmlns="'+ns+'package/2006/relationships">'+entries.map(([id,type,target])=>'<Relationship Id="'+id+'" Type="'+office+'/'+type+'" Target="'+target+'"/>').join('')+'</Relationships>';
 const types=[['/xl/workbook.xml','sheet.main'],['/xl/worksheets/sheet1.xml','worksheet'],['/xl/styles.xml','styles']];
 files.set('[Content_Types].xml','<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+types.map(([path,t])=>'<Override PartName="'+path+'" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+t+'+xml"/>').join('')+'</Types>');
 files.set('_rels/.rels',rels([['rId1','officeDocument','xl/workbook.xml']]));
 files.set('xl/workbook.xml','<workbook xmlns="'+main+'" xmlns:r="'+office+'"><sheets><sheet name="'+title+'"  sheetId="1" r:id="rId1"/></sheets></workbook>');
 files.set('xl/_rels/workbook.xml.rels',rels([['rId1','worksheet','worksheets/sheet1.xml'],['rId2','styles','styles.xml']]));
 files.set('xl/styles.xml','<styleSheet xmlns="'+main+'"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF164E55"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="4" applyNumberFormat="1"/><xf fontId="2" numFmtId="4" applyNumberFormat="1" applyFont="1"/><xf fontId="2" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
 files.set('xl/worksheets/sheet1.xml',sheet(data,persons));
 return zipWorkbookFiles(files);
}

// XLSX is a ZIP package. Store its UTF-8 XML parts without compression.
function zipWorkbookFiles(files){
 const encoder=new TextEncoder(),local=[],central=[];
 let offset=0,centralSize=0;
 const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let v=i;for(let bit=0;bit<8;bit++)v=(v>>>1)^((v&1)?0xedb88320:0);return v;
 });
 function header(length,signature){
  const view=new DataView(new ArrayBuffer(length));view.setUint32(0,signature,true);return view;
 }
 for(const [path,xml] of files){
  const name=encoder.encode(path),bytes=encoder.encode(xml);
  let crc=-1;for(const byte of bytes)crc=(crc>>>8)^crcTable[(crc^byte)&255];crc=(~crc)>>>0;
  const entry=header(30,0x04034b50);
  entry.setUint16(4,20,true);entry.setUint16(12,33,true);entry.setUint32(14,crc,true);
  entry.setUint32(18,bytes.length,true);entry.setUint32(22,bytes.length,true);entry.setUint16(26,name.length,true);
  local.push(entry.buffer,name,bytes);
  const index=header(46,0x02014b50);
  index.setUint16(4,20,true);index.setUint16(6,20,true);index.setUint16(14,33,true);
  index.setUint32(16,crc,true);index.setUint32(20,bytes.length,true);index.setUint32(24,bytes.length,true);
  index.setUint16(28,name.length,true);index.setUint32(42,offset,true);
  central.push(index.buffer,name);
  offset+=30+name.length+bytes.length;centralSize+=46+name.length;
 }
 const end=header(22,0x06054b50);end.setUint16(8,files.size,true);end.setUint16(10,files.size,true);
 end.setUint32(12,centralSize,true);end.setUint32(16,offset,true);
 return new Blob([...local,...central,end.buffer],{type:historyMime});
}
