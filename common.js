'use strict';
const $=id=>document.getElementById(id);
const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>(n/100).toLocaleString('pl-PL',{minimumFractionDigits:2,maximumFractionDigits:2})+' zł';
const today=()=>new Date().toLocaleDateString('sv-SE');
const opts=(pairs,val)=>pairs.map(([v,t])=>'<option value="'+esc(v)+'" '+(String(v)===String(val)?'selected':'')+'>'+esc(t)+'</option>').join('');
const sel=(id,label,pairs,val)=>'<label>'+label+'<select id="'+id+'">'+opts(pairs,val)+'</select></label>';
const inp=(id,label,type,val,attrs='')=>'<label>'+label+'<input required id="'+id+'" type="'+type+'" value="'+esc(val)+'" '+attrs+'></label>';
const num=x=>'<td class="num">'+money(x)+'</td>';
const table=(heads,rows)=>'<div class="scroll"><table><thead><tr>'+heads.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows+'</tbody></table></div>';
const panel=(title,button,body)=>'<section class="panel"><div class="panelhead"><h2>'+title+'</h2>'+button+'</div>'+body+'</section>';
function modal(title,html,fn,label='Zapisz'){
 $('modalTitle').textContent=title;$('fields').innerHTML=html;$('error').textContent='';$('submit').textContent=label;saveForm=fn;$('dialog').showModal();
}
function shiftMonth(value, delta) {
 const [year, number] = value.split('-').map(Number);
 const date = new Date(year, number - 1 + delta, 1);
 return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
}

function renderMonthPicker() {
 if (!monthChosen && window.location?.search) {
  const requested = new URLSearchParams(window.location.search).get('m');
  if (requested >= start && /^\d{4}-(0[1-9]|1[0-2])$/.test(requested)) {
   month = requested;
   monthChosen = true;
  }
 }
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

let monthChosen = false;
function refreshOpeningMonth() {
 if (!monthChosen && !db.fund && db.location !== 'loans') {
  month = firstOpen();
  renderMonthPicker();
 }
 render();
}

function selectMonth(value) {
 if (value < start || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return;
 monthChosen = true;
 month = value;
 renderMonthPicker();
 render();
}
if ($('month')) {
  $('month').onchange = event => selectMonth(event.target.value);
  $('prevMonth').onclick = () => selectMonth(shiftMonth(month, -1));
  $('nextMonth').onclick = () => selectMonth(shiftMonth(month, 1));
}
if ($('backup')) {
$('cancel').onclick=()=>$('dialog').close();
$('form').onsubmit=e=>{e.preventDefault();try{saveForm();$('dialog').close()}catch(err){$('error').textContent=err.message}};
let backupUrl;
$('backup').onclick = () => {
 const content = JSON.stringify(db, null, 2);
 const filename = backupPrefix + today() + '.json';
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

}

function fundSum(rows,filter) {
  return rows.reduce((total,row) => total + (filter(row) ? row.amount : 0), 0);
}

function fundTotals(db,m) {
  const earlier = r => r.m < m;
  const current = r => r.m === m;
  const opening = fundSum(db.payments,earlier) + fundSum(db.interest,earlier) - fundSum(db.bills,r => earlier(r) && r.offset === undefined);
  const payments = fundSum(db.payments,current);
  const interest = fundSum(db.interest,current);
  const bills = fundSum(db.bills,current);
  const offsets = fundSum(db.bills,r => current(r) && r.offset !== undefined);
  const outflow = bills-offsets;
  return {opening,payments,interest,bills,offsets,outflow,closing:opening+payments+interest-outflow};

}

