'use strict';
const $=id=>document.getElementById(id);
const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>(n/100).toLocaleString('pl-PL',{minimumFractionDigits:2,maximumFractionDigits:2})+' zł';
const today=()=>new Date().toLocaleDateString('sv-SE');
const key='rozliczenia-domowe:dom:v1';
let raw=localStorage.getItem(key),db;
try{db=raw?validate(JSON.parse(raw)):initial()}catch{alert('Nie udało się odczytać danych. Wczytaj poprawną kopię.');db=initial()}
let month=start,page='Rozliczenie',saveForm;
function commit(fn){if(localStorage.getItem(key)!==raw)throw Error('Dane zmieniły się w innej karcie. Odśwież stronę przed zapisem.');const next=structuredClone(db);fn(next);validate(next);checkLock(db,next);const json=JSON.stringify(next);localStorage.setItem(key,json);raw=json;db=next;render();window.dispatchEvent(new Event('settlementchange'))}
const edits = new Set(['pay','editPay','add','edit','skip','config','res']);
const action=(label,fn,arg='',style='')=>isClosed() && edits.has(fn) ? '' : '<button type="button" class="'+style+'" data-fn="'+fn+'" data-arg="'+esc(arg)+'">'+esc(label)+'</button>';
const opts=(pairs,val)=>pairs.map(([v,t])=>'<option value="'+esc(v)+'" '+(String(v)===String(val)?'selected':'')+'>'+esc(t)+'</option>').join('');
const sel=(id,label,pairs,val)=>'<label>'+label+'<select id="'+id+'">'+opts(pairs,val)+'</select></label>';
const inp=(id,label,type,val,attrs='')=>'<label>'+label+'<input required id="'+id+'" type="'+type+'" value="'+esc(val)+'" '+attrs+'></label>';
const num=x=>'<td class="num">'+money(x)+'</td>';
const table=(heads,rows)=>'<div class="scroll"><table><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table></div>';
const panel=(title,button,body)=>'<section class="panel"><div class="panelhead"><h2>'+title+'</h2>'+button+'</div>'+body+'</section>';
const monthly=()=>db.bills.filter(b=>b.m===month);
const monthName=()=>new Date(month+'-15T12:00:00').toLocaleDateString('pl-PL',{month:'long',year:'numeric'});
let personOpts=people.map((p,i)=>[i,p]);
function report(i){
 const s=balance(db,month,i),rows=monthly().map(b=>{const d=detail(db,b);if(!d.shares[i]&&d.payer!==i)return '';
 return '<tr><td>'+esc(b.desc?cats[b.c]+' · '+b.desc:cats[b.c])+'</td>'+num(b.amount)+'<td>'+esc(rules[d.rule])+' ('+d.w[i]+'/'+d.t+')</td>'+num(d.shares[i])+num(d.payer===i?b.amount:0)+'</tr>'}).join('');
 const line=(t,v)=>'<div class="line"><span>'+t+'</span><b>'+money(v)+'</b></div>';
 return '<article class="report"><small>ROZLICZENIE DOMU</small><h2>'+esc(people[i])+' · '+monthName()+'</h2>'+line(s.total<0?'Do zwrotu od rozliczającego':'Do wpłaty',Math.abs(s.total))+table(['Wydatek','Rachunek','Podział','Twój udział','Opłacone dostawcy'],rows)+line(s.prior<0?'Nadpłata z poprzednich miesięcy':'Zaległość z poprzednich miesięcy',Math.abs(s.prior))+line('Twój udział w kosztach',s.cost)+line('Zapłacono dostawcom z Twoich środków',s.paid)+line('Wpłaty do rozliczającego pomniejszone o zwroty',s.transfer)+'<p class="muted">Sporządzono '+new Date().toLocaleDateString('pl-PL')+'</p></article>';
}
function overview(){
 const bills=monthly(),sum=bills.reduce((a,b)=>a+b.amount,0);
 let cards='<div class="card"><h3>Koszty Domu</h3><div class="amount">'+money(sum)+'</div><p class="muted">Rachunki za '+monthName()+'</p></div>';
 for(const i of [2,0]){const s=balance(db,month,i);cards+='<div class="card"><h3>'+esc(people[i])+'</h3><div class="amount">'+money(Math.abs(s.total))+'</div><p class="muted">'+(s.total<0?'Do zwrotu od rozliczającego':s.total?'Do wpłaty':'Rozliczono')+'</p><div class="btns">'+action('Raport','report',i)+action('Wpłata / zwrot','pay',i)+'</div></div>'}
 let rows='';
 for(let c=0;c<cats.length;c++){
 const items=bills.filter(b=>b.c===c);
 if(!items.length&&c!==10)rows+=emptyBill(c);
 for(const b of items){const d=detail(db,b);rows+='<tr><td>'+cats[c]+(b.desc?'<div class="muted">'+esc(b.desc)+'</div>':'')+'</td>'+num(b.amount)+'<td>'+esc(people[d.payer])+'</td>'+d.shares.map(num).join('')+'<td>'+action('Szczegóły','edit',b.id)+'</td></tr>'}
 }
 return '<div class="cards">'+cards+'</div>'+panel('Rachunki',action('Dodaj rachunek','add','','primary'),table(['Wydatek','Kwota','Zapłacił',...people.map(esc),''],rows));
}
function transfers(){
 const items=db.payments.filter(p=>p.m===month).sort((a,b)=>b.date.localeCompare(a.date));
 return panel('Wpłaty i zwroty',action('Dodaj przelew','pay',2,'primary'),items.length?table(['Data','Osoba','Rodzaj','Kwota',''],items.map(p=>'<tr><td>'+esc(p.date)+'</td><td>'+esc(people[p.person])+'</td><td>'+(p.amount>0?'Wpłata do rozliczającego':'Zwrot od rozliczającego')+'</td>'+num(Math.abs(p.amount))+'<td>'+action('Edytuj','editPay',p.id)+'</td></tr>').join('')):'<p class="empty">Brak przelewów przypisanych do tego miesiąca.</p>');
}
function settings(){
 const groups=effective(db.residents,month).groups;
 return panel('Mieszkańcy',action('Zmień skład','res'),table(['Rodzina','Połówka','Liczba osób','Mieszkańcy'],groups.map((g,i)=>'<tr><td>'+esc(people[i])+'</td><td>'+(i===2?'część B':'część A')+'</td><td>'+g.length+'</td><td>'+g.map(esc).join(', ')+'</td></tr>').join('')))+panel('Domyślne zasady','',table(['Kategoria','Płatnik','Reguła','Od miesiąca',''],cats.map((c,i)=>{const s=effective(db.config[i],month);return '<tr><td>'+c+'</td><td>'+esc(people[s.payer])+'</td><td>'+esc(rules[s.rule])+(s.rule==='own'?' ('+s.weights.join(' : ')+')':'')+'</td><td>'+s.m+'</td><td>'+action('Zmień','config',i)+'</td></tr>'}).join('')));
}
function render(){
 const first = effective(db.residents,start).groups;
 first.forEach((group,i)=>{people[i]=group[0]||('Rodzina '+String.fromCharCode(65+i))});
 personOpts=people.map((name,i)=>[i,name]);
 rules.two='Po połowie · '+people[1]+' i '+people[2];
 $('historyScope').options[0].textContent='Dom + wszystkie rodziny';
 for(const option of Array.from($('historyScope').options).slice(1))option.textContent='Dom + '+people[option.value];

 const pages=['Rozliczenie','Przelewy','Ustawienia','Analizy'];$('nav').innerHTML=pages.map(n=>action(n,'page',n,n===page?'active':'')).join('');
 $('heading').textContent=page==='Rozliczenie'?monthName().replace(/^./,x=>x.toUpperCase()):page;
 const views = {Rozliczenie:overview, Przelewy:transfers, Ustawienia:settings, Analizy:comparison};
 const bar = page === 'Rozliczenie' || (isClosed() && page !== 'Analizy') ? periodBar() : '';
 $('view').innerHTML = bar + views[page]();
 if (page === 'Analizy') $('chartScope').onchange = event => {
   chartScope = event.target.value;
   render();
 };
}
function modal(title,html,fn,label='Zapisz'){
 $('modalTitle').textContent=title;$('fields').innerHTML=html;$('error').textContent='';$('submit').textContent=label;saveForm=fn;$('dialog').showModal();
}
function ruleFields(s){
 return sel('payer','Kto płaci dostawcy',personOpts,s.payer)+sel('rule','Zasada podziału',Object.entries(rules),s.rule)+'<div class="group" id="weights">'+people.map((p,i)=>inp('w'+i,'Waga · '+esc(p),'number',s.weights[i],'min="0" max="10000"')).join('')+'</div>';
}
function wireRules(){const r=$('rule');function update(){$('weights').hidden=r.value!=='own'}r.onchange=update;update()}
function ruleValue(){return {payer:+$('payer').value,rule:$('rule').value,weights:people.map((_,i)=>+$('w'+i).value)}}
function moneyField(value){return inp('amt','Kwota (zł)','number',value? (value/100).toFixed(2):'','min="0.01" max="100000000" step="0.01"')}
function bill(b,c){
 const category=b?.c??c??0,defaults=i=>effective(db.config[i],month);
 const s=b?.override??defaults(category);
 modal(b?'Szczegóły rachunku':'Nowy rachunek',sel('cat','Kategoria',cats.map((n,i)=>[i,n]),category)+moneyField(b?.amount)+'<label>Opis<input id="desc" maxlength="500" value="'+esc(b?.desc??'')+'"></label><div id="split">'+ruleFields(s)+'</div><p class="muted" id="calculation"></p>'+(b?action('Usuń rachunek','delBill',b.id,'danger'):''),()=>{
 const c=+$('cat').value,desc=$('desc').value.trim();if(c===10&&!desc)throw Error('Wpisz opis wydatku INNE dom.');
 const value={id:b?.id??crypto.randomUUID(),m:month,c,desc,amount:Math.round(+$('amt').value*100)};
 const cfg=ruleValue(),def=defaults(c);if(cfg.rule!==def.rule||cfg.payer!==def.payer||(cfg.rule==='own'&&String(def.weights)!==String(cfg.weights)))value.override=cfg;
 commit(d=>{d.bills=d.bills.filter(x=>x.id!==value.id);d.bills.push(value);
 if(d.skipped?.[month]) d.skipped[month]=d.skipped[month].filter(i=>i!==c)});
 });
 function calc(){try{const d=detail(db,{m:month,c:+$('cat').value,amount:Math.round(+$('amt').value*100),override:ruleValue()});$('calculation').textContent=people.map((p,i)=>p+' '+d.w[i]+'/'+d.t+' = '+money(d.shares[i])).join(' · ')}catch{$('calculation').textContent='Sprawdź proporcje.'}}
 function setup(){wireRules();$('split').oninput=calc;$('amt').oninput=calc;calc()}
 $('cat').onchange=()=>{$('split').innerHTML=ruleFields(defaults(+$('cat').value));setup()};setup();
}
function payment(i,p){
 modal('Wpłata lub zwrot',sel('person','Osoba',[personOpts[2],personOpts[0]],i)+sel('direction','Rodzaj przelewu',[[1,'Wpłata do rozliczającego'],[-1,'Zwrot od rozliczającego']],p?.amount<0?-1:1)+moneyField(Math.abs(p?.amount??0))+inp('date','Data przelewu','date',p?.date??today())+inp('period','Za miesiąc','month',p?.m??month,'min="2026-11"')+(p?action('Usuń przelew','delPay',p.id,'danger'):''),()=>{
 const item={id:p?.id??crypto.randomUUID(),person:+$('person').value,amount:Math.round(+$('amt').value*100)*+$('direction').value,m:$('period').value,date:$('date').value};commit(d=>{d.payments=d.payments.filter(x=>x.id!==item.id);d.payments.push(item)})});
}
const from=()=>inp('from','Obowiązuje od miesiąca','month',month,'min="2026-11"');
function replaceAt(list,entry){return [...list.filter(s=>s.m!==entry.m),entry]}
const actions={
 close:closePeriod, reopen:reopenPeriod, go:selectMonth, skip:c=>toggleSkipped(+c),
 page:n=>{page=n;render()},report:i=>modal('Raport miesięczny',report(+i),()=>{$('printout').innerHTML=report(+i);window.print()},'Drukuj / zapisz PDF'),
 add:c=>bill(null,c===''?0:+c),edit:id=>bill(db.bills.find(b=>b.id===id)),pay:i=>payment(+i),editPay:id=>{const p=db.payments.find(p=>p.id===id);payment(p.person,p)},
 res:()=>{const groups=effective(db.residents,month).groups;modal('Skład rodzin',from()+people.map((p,i)=>'<label>'+esc(p)+' · jedna osoba w wierszu<textarea id="g'+i+'">'+esc(groups[i].join('\n'))+'</textarea></label>').join(''),()=>{const m=$('from').value,groups=people.map((_,i)=>$('g'+i).value.split('\n').map(s=>s.trim()).filter(Boolean));commit(d=>{d.residents=replaceAt(d.residents,{m,groups})})})},
 config:c=>{const cfg=effective(db.config[c],month);modal(cats[c]+' · zasady',from()+ruleFields(cfg),()=>{const entry={m:$('from').value,...ruleValue()};commit(d=>{d.config[c]=replaceAt(d.config[c],entry)})});wireRules()},
 delBill:id=>remove('bills',id),delPay:id=>remove('payments',id)
};
function remove(collection,id){if(confirm('Usunąć ten wpis?')){commit(d=>{d[collection]=d[collection].filter(x=>x.id!==id)});$('dialog').close()}}
document.addEventListener('click',e=>{const b=e.target.closest('[data-fn]');if(b)try{actions[b.dataset.fn](b.dataset.arg)}catch(err){alert(err.message)}});
function shiftMonth(value, delta) {
 const [year, number] = value.split('-').map(Number);
 const date = new Date(year, number - 1 + delta, 1);
 return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
}

function renderMonthPicker() {
 const lastYear = Math.min(9999, Math.max(new Date().getFullYear(), Number(month.slice(0, 4))) + 1);
 const choices = [];
 const formatter = new Intl.DateTimeFormat('pl-PL', {month:'long', year:'numeric'});
 for (let value = start; value <= lastYear + '-12'; value = shiftMonth(value, 1)) {
  const name = formatter.format(new Date(value + '-01T12:00:00'));
  choices.push([value, name[0].toUpperCase() + name.slice(1)]);
  if (value === '9999-12') break;
 }
 $('month').innerHTML = opts(choices, month);
 $('prevMonth').disabled = month === start;
 $('nextMonth').disabled = month === '9999-12';
}

function selectMonth(value) {
 if (value < start || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return;
 month = value;
 renderMonthPicker();
 render();
}
$('month').onchange = event => selectMonth(event.target.value);
$('prevMonth').onclick = () => selectMonth(shiftMonth(month, -1));
$('nextMonth').onclick = () => selectMonth(shiftMonth(month, 1));
renderMonthPicker();
$('cancel').onclick=()=>$('dialog').close();
$('form').onsubmit=e=>{e.preventDefault();try{saveForm();$('dialog').close()}catch(err){$('error').textContent=err.message}};
let backupUrl;
$('backup').onclick = () => {
 const content = JSON.stringify(db, null, 2);
 const filename = 'Rozliczenia-Domu-' + today() + '.json';
 const link = $('downloadBackup');
 backupUrl = URL.createObjectURL(new Blob([content], {type:'application/json'}));
 link.href = backupUrl;
 link.download = filename;
 $('backupText').value = content;
 $('backupName').textContent = filename;
 $('manualBackup').open = false;
 $('backupStatus').textContent = 'Wybierz sposób zapisania pliku.';
 $('saveAs').hidden = typeof window.showSaveFilePicker !== 'function';
 $('backupDialog').showModal();
};
$('backupDialog').onclose = () => {
 const usedUrl = backupUrl;
 setTimeout(() => URL.revokeObjectURL(usedUrl), 60000);
};
$('downloadBackup').onclick = () => {
 $('backupStatus').textContent = 'Sprawdź pobrane pliki w przeglądarce. Jeśli pliku tam nie ma, skorzystaj z zapisu ręcznego poniżej.';
};
$('saveAs').onclick = async () => {
 try {
  const handle = await window.showSaveFilePicker({suggestedName:$('downloadBackup').download,
   types:[{description:'Kopia rozliczeń', accept:{'application/json':['.json']}}]});
  const writer = await handle.createWritable();
  await writer.write($('backupText').value);
  await writer.close();
  $('backupStatus').textContent = 'Zapisano plik ' + handle.name + '.';
 } catch (error) {
  $('backupStatus').textContent = error.name === 'AbortError' ? 'Anulowano zapis.' : 'Przeglądarka nie udostępniła zapisu. Wybierz „Pobierz plik JSON” lub zapis ręczny.';
 }
};
$('copyBackup').onclick = async () => {
 const field = $('backupText');
 try {
  await navigator.clipboard.writeText(field.value);
  $('backupStatus').textContent = 'Skopiowano dane. Wklej je do pliku i zapisz z rozszerzeniem .json.';
 } catch {
  field.focus();
  field.select();
  $('backupStatus').textContent = 'Treść została zaznaczona. Użyj polecenia Kopiuj.';
 }
};
$('restore').onclick=()=>$('file').click();
$('file').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;const next=validate(JSON.parse(await f.text()));if(db.closedThrough && (!next.closedThrough || next.closedThrough < db.closedThrough))throw Error('Najpierw otwórz zamknięte miesiące, których dotyczy przywracana kopia.');
 checkLock(db,next);
 if(confirm('Zastąpić bieżące dane kopią zawierającą '+next.bills.length+' rachunków i '+next.payments.length+' przelewów?'))commit(d=>{delete d.skipped;delete d.closedThrough;Object.assign(d,next)})}catch(err){alert('Nie udało się wczytać kopii. '+err.message)}finally{e.target.value=''}};
render();

let historyRequest=0;
let historyUrl;
function releaseHistory(){
 historyRequest++;
 if(historyUrl){const old=historyUrl;setTimeout(()=>URL.revokeObjectURL(old),60000);historyUrl=null}
}
async function prepareHistory(){
 releaseHistory();
 const request=historyRequest,scope=$('historyScope').value,link=$('historyDownload');
 link.hidden=true;
 $('historyStatus').textContent='Przygotowywanie skoroszytu…';
 try{
  const blob=await historyWorkbook(db,scope==='all'?[2,0,1]:[Number(scope)]);
  if(request!==historyRequest)return;
  historyUrl=URL.createObjectURL(blob);
  link.href=historyUrl;link.download='Historia-Domu-'+(scope==='all'?'pelna':people[Number(scope)])+'-'+today()+'.xlsx';
  link.hidden=false;$('historyStatus').textContent=link.download;
 }catch(error){if(request===historyRequest)$('historyStatus').textContent='Nie udało się przygotować pliku. '+error.message}
}
$('exportHistory').onclick=()=>{$('historyDialog').showModal();prepareHistory()};
$('historyScope').onchange=prepareHistory;
$('historyDialog').onclose=releaseHistory;
