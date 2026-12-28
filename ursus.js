'use strict';

const key = 'rozliczenia-domowe:ursus:v1';
const backupPrefix = 'Ursus-';
const cats = ['Prąd', 'Czynsz', 'Podatek', 'Inne'];
const earliest = '2026-11';
let start = earliest;
const currentMonth = new Date().toLocaleDateString('sv-SE', {timeZone:'Europe/Warsaw'}).slice(0,7);
const validMonth = m => typeof m === 'string' && /^2[0-9]\d\d-(0[1-9]|1[0-2])$/.test(m) && m >= earliest;
let raw = localStorage.getItem(key);
let db = {location:'ursus', version:1, from:currentMonth, bills:[], payments:[]};
let page = 'Rozliczenie';
let saveForm;
try {
  if (raw) db = validate(JSON.parse(raw));
} catch {
  alert('Błąd odczytu danych Ursusa. Wczytaj poprawną kopię przed zapisem.');
}
let month = firstOpen();

function validate(data) {
  if (data?.location !== 'ursus' || data.version !== 1 || !validMonth(data.from) ||
      !Array.isArray(data.bills) || !Array.isArray(data.payments)) {
    throw Error('Wybierz kopię rozliczeń Ursusa.');
  }
  validatePeriods(data, m => validMonth(m) && m >= data.from);
  const seen = new Set();
  for (const row of [...data.bills, ...data.payments]) {
    if (!validMonth(row.m) || row.m < data.from || typeof row.id !== 'string' || !row.id ||
        seen.has(row.id) || !Number.isSafeInteger(row.amount) || !row.amount ||
        Math.abs(row.amount) > 1e10 || typeof row.desc !== 'string') {
      throw Error('Niepoprawny wpis w rozliczeniu Ursusa.');
    }
    seen.add(row.id);
  }
  if (data.bills.some(b => b.amount < 0 || !Number.isInteger(b.c) || !cats[b.c]) ||
      data.payments.some(p => !/^\d{4}-\d{2}-\d{2}$/.test(p.date))) {
    throw Error('Sprawdź kategorię, kwotę lub datę.');
  }
  return data;
}

function persist(next) {
  if (localStorage.getItem(key) !== raw) throw Error('Dane zmieniły się w innej karcie. Odśwież stronę.');
  const json = JSON.stringify(validate(next));
  localStorage.setItem(key, json);
  raw = json;
  db = next;
  window.dispatchEvent(new Event('settlementchange'));
}

function commit(change) {
  if (raw) validate(JSON.parse(raw));
  const next = structuredClone(db);
  if (!raw || month < next.from) next.from = month;
  for (const plan of next.schedules || []) {
    if (plan.m < next.from) next.from = plan.m;
  }
  if (db.closedThrough && next.from !== db.from) throw Error('Najpierw otwórz wcześniejsze rozliczenia.');
  change(next);
  checkLock(db, next);
  persist(next);
  render();
}

const monthly = () => db.bills.filter(b => b.m === month);
const monthName = () => new Date(month+'-15T12:00:00').toLocaleDateString('pl-PL',{month:'long',year:'numeric'});
const sum = rows => rows.reduce((total,row) => total + row.amount, 0);
const amountField = value => inp('amt','Kwota (zł)','number',value ? (Math.abs(value)/100).toFixed(2) : '',
  'min="0.01" max="100000000" step="0.01"');
const description = row => '<label>Opis<input id="desc" maxlength="300" value="'+esc(row?.desc || '')+'"></label>';
const edits = new Set(['pay','editPay','add','edit','removeBill','removePay']);
function action(label,fn,arg='',style='') {
  if (isClosed() && edits.has(fn)) return '';
  const aria = label === '+' ? ' aria-label="Dodaj kolejny rachunek · '+cats[arg]+'"' : '';
  return '<button type="button"'+aria+' class="'+style+'" data-fn="'+fn+'" data-arg="'+esc(arg)+'">'+esc(label)+'</button>';
}

function totals(period) {
  const prior = row => row.m < period;
  const opening = sum(db.bills.filter(prior)) - sum(db.payments.filter(prior));
  const costs = cats.map((_,c) => sum(previousBills(c,period)));
  const total = costs.reduce((a,b) => a+b,0);
  const paid = sum(db.payments.filter(p => p.m === period));
  return {opening,costs,total,paid,end:opening+total-paid};
}

function balanceLabel(value) {
  if (value < 0) return 'Nadpłata Kazimierza';
  return value ? 'Do zapłaty przez Kazimierza' : 'Rozliczono';
}

function summaryCards(s) {
  const card = (title,amount,note) => '<div class="card"><h3>'+title+'</h3><div class="amount">'+
    money(amount)+'</div><p class="muted">'+note+'</p></div>';
  return '<div class="cards">'+card(balanceLabel(s.end),Math.abs(s.end),'Saldo z poprzednich miesięcy · '+money(s.opening))+
    card('Koszty Ursusa',s.total,'Opłacił Przemek')+card('Zwroty netto',s.paid,'Od Kazimierza')+'</div>';
}

function billRows() {
  const rows = cats.map((name,c) => {
    const items = previousBills(c,month);
    const status = db.skipped?.[month]?.includes(c) ? 'Bez rachunku' :
      pendingCategories().includes(c) ? 'Do potwierdzenia' :
      schedule(c).mode === 'optional' ? 'Nieregularny' : scheduledNow(schedule(c)) ? 'Brak rachunku' : 'Poza terminem';
    if (items.length) {
      return items.map((b,i) => '<tr><td>'+name+'<div class="muted">'+esc(b.desc)+'</div></td>'+
        num(b.amount)+'<td><div class="entry-actions">'+action('Edytuj','edit',b.id)+
        (i === items.length-1 ? action('+','add',c) : '')+'</div></td></tr>').join('');
    }
    return '<tr><td>'+name+'</td>'+
      '<td class="muted">'+status+'</td><td>'+action('Dodaj','add',c)+'</td></tr>';
  }).join('');
  return '<div class="entries">'+panel('Rachunki','<div class="btns">'+action('Raport dla Kazimierza','report')+copyButton(0)+'</div>',
    table(['Kategoria','Kwota',''],rows))+'</div>';
}

function transfers() {
  const items = db.payments.filter(p => p.m === month).sort((a,b) => b.date.localeCompare(a.date));
  const rows = items.map(p => '<tr><td>'+esc(p.date)+'<div class="muted">'+
    (p.amount > 0 ? 'Od Kazimierza' : 'Do Kazimierza')+' '+esc(p.desc)+'</div></td>'+
    num(Math.abs(p.amount))+'<td>'+action('Edytuj','editPay',p.id)+'</td></tr>').join('');
  return '<div class="entries">'+panel('Przelewy',action('Dodaj przelew','pay','','primary'),
    rows ? table(['Data i kierunek','Kwota',''],rows) : '<p class="empty">Brak przelewów za ten miesiąc.</p>')+'</div>';
}

function render() {
  const minimum = db.closedThrough ? db.from : earliest;
  if (start !== minimum || month < minimum) {
    start = minimum;
    if (month < minimum) month = firstOpen();
    renderMonthPicker();
  }
  $('heading').textContent = monthName();
  const pages = ['Rozliczenie','Przelewy','Historia','Ustawienia','Analizy'];
  $('nav').innerHTML = pages.map(n => action(n,'page',n,n===page ? 'active' : '')).join('');
  const summary = summaryCards(totals(month));
  const views = {
    Rozliczenie: () => summary + periodBar() + pendingPanel() + billRows() + transfers(),
    Historia: historyView,
    Przelewy: () => summary + transfers(),
    Ustawienia: () => recurringSettings(),
    Analizy: () => comparison()
  };
  $('view').innerHTML = views[page]();
}

function bill(original,c,draft) {
  const source = original || draft;
  modal(cats[c]+' · '+monthName(),'<input type="hidden" id="cat" value="'+c+'">'+
    amountField(source?.amount)+description(source)+meterFields(original)+scopeControl()+
    (original ? action('Usuń rachunek','removeBill',original.id,'danger') : ''), () => {
    const item = {id:original?.id || crypto.randomUUID(),c,m:month,
      amount:Math.round(100*$('amt').value),desc:$('desc').value.trim()};
    readMeter(item);
    if (c === 3 && !item.desc) throw Error('Opisz wydatek w kategorii Inne.');
    commit(data => {
      saveScheduleChoice(data,item,original,$('scope').value);
      if (data.skipped?.[month]) data.skipped[month] = data.skipped[month].filter(i => i !== c);
      data.bills = data.bills.filter(b => b.id !== item.id).concat(item);
    });
  });
  wireMeter(c,'amt',original);
  wireScope('cat','amt',original);
}

function payment(original) {
  const amount = original?.amount ?? totals(month).end;
  modal('Przelew za '+monthName(),sel('direction','Kierunek',[[1,'Kazimierz → Przemek'],[-1,'Przemek → Kazimierz']],amount < 0 ? -1 : 1)+
    amountField(amount)+inp('date','Data przelewu','date',original?.date || today())+description(original)+
    (original ? action('Usuń przelew','removePay',original.id,'danger') : ''), () => {
    const item = {id:original?.id || crypto.randomUUID(),m:month,date:$('date').value,
      amount:Math.round(100*$('amt').value)*Number($('direction').value),desc:$('desc').value.trim()};
    commit(data => {data.payments = data.payments.filter(p => p.id !== item.id).concat(item);});
  });
}

function removeEntry(list,id) {
  if (!confirm('Usunąć ten wpis?')) return;
  commit(data => {data[list] = data[list].filter(row => row.id !== id);});
  $('dialog').close();
}

function report() {
  const s = totals(month);
  const line = (name,amount) => '<div class="line"><span>'+esc(name)+'</span><b>'+money(amount)+'</b></div>';
  const content = '<div class="report"><h2>Ursus · '+monthName()+'</h2><p>Pracownia Kazimierza · rachunki opłacił Przemek</p>'+
    (isClosed() ? '' : '<p>Rozliczenie wstępne</p>')+
    monthly().map(b => line([cats[b.c],b.desc].filter(Boolean).join(' · '),b.amount)).join('')+
    line('Razem koszty',s.total)+line('Saldo początkowe',s.opening)+line('Zwroty netto od Kazimierza',s.paid)+
    line(balanceLabel(s.end),Math.abs(s.end))+'</div>';
  $('printout').innerHTML = content;
  modal('Raport dla Kazimierza',content,() => { $('dialog').close(); window.print(); },'Drukuj / PDF');
}

const actions = {
  page: name => {page = name; render();},
  go: selectMonth, close: closePeriod, reopen: reopenPeriod, add: openBillMenu,
  edit: id => {const row = db.bills.find(b => b.id === id); bill(row,row.c);},
  pay: () => payment(), editPay: id => payment(db.payments.find(p => p.id === id)),
  removeBill: id => removeEntry('bills',id), removePay: id => removeEntry('payments',id), report
};
document.addEventListener('click', event => {
  const button = event.target.closest('[data-fn]');
  if (!button) return;
  try { actions[button.dataset.fn](button.dataset.arg); }
  catch (error) { alert(error.message); }
});

$('file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';
  try {
    const next = validate(JSON.parse(await file.text()));
    if (confirm('Zastąpić dane Ursusa wybraną kopią?')) {
      persist(next);
      monthChosen = false;
      refreshOpeningMonth();
    }
  } catch (error) { alert(error.message); }
};

function ursusSheet(data) {
  const last = [...data.bills,...data.payments].reduce((end,row) => row.m > end ? row.m : end,
    data.closedThrough || data.from);
  const months = [];
  for (let m=data.from; m<=last; m=shiftMonth(m,1)) months.push(m);
  const values = months.map(totals);
  const text = label => '<c t="inlineStr" s="1"><is><t>'+xEsc(label)+'</t></is></c>';
  const row = (label,read,style=2) => '<row>'+text(label)+values.map(s =>
    '<c s="'+style+'"><v>'+(read(s)/100).toFixed(2)+'</v></c>').join('')+'</row>';
  return '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'+
    '<cols><col min="1" max="1" width="32" customWidth="1"/><col min="2" max="'+(months.length+1)+'" width="16" customWidth="1"/></cols>'+
    '<sheetData><row>'+text('Ursus · Kazimierz')+months.map(text).join('')+'</row>'+
    cats.map((name,c) => row(name,s => s.costs[c])).join('')+row('Suma kosztów',s => s.total,3)+
    row('Saldo początkowe',s => s.opening)+row('Zwroty netto od Kazimierza',s => s.paid)+
    row('Saldo końcowe',s => s.end,3)+'</sheetData></worksheet>';
}

$('exportHistory').onclick = async () => {
  try {
    const blob = await historyWorkbook(db,[],ursusSheet,'Historia Ursusa');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = backupPrefix+today()+'.xlsx';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),60000);
  } catch (error) { alert(error.message); }
};

renderMonthPicker();
render();
