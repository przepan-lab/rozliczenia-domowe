'use strict';

const dashboardModules = {
  dom: {name:'Dom', file:'rozliczenia-domowe.json'},
  czarnocin: {name:'Czarnocin', file:'czarnocin.json'},
  ursus: {name:'Ursus', file:'ursus.json'},
  pozyczki: {name:'Pożyczki', file:'pozyczki.json'}
};
const key = 'rozliczenia-domowe:pulpit';
const baseline = start;
const page = 'Pulpit';
const current = new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'}).slice(0,7);
let month = current < start ? start : current;
let snapshots = {};
let db;
const monthly = () => db.bills.filter(b => b.m===month);

function updateDashboard(values) {
  snapshots = values;
  render();
}

// Never merge or publish snapshots here. The individual modules own their edits.
function source(id) {
  const storage = 'rozliczenia-domowe:'+id+':v1';
  const remote = snapshots[id];
  const local = localStorage.getItem(storage);
  let data = JSON.parse(local);
  let note = 'Dane lokalne';
  if (remote?.data) {
    const base = JSON.parse(localStorage.getItem(storage+':drive-base'));
    if (!local || local===JSON.stringify(remote.data) || (base?.json===local && remote.parents.has(base.id))) {
      data = remote.data;
      note = 'Dysk Google';
    } else if (base?.id===remote.id) {
      note = 'Lokalne zmiany do synchronizacji';
    } else {
      return {warning:'Kopie różnią się. Wybierz wersję w module.'};
    }
  } else if (remote?.error) {
    return {warning:'Sprawdź synchronizację w module. '+remote.error};
  } else if (remote) {
    note = 'Dane lokalne · brak kopii na Dysku';
  }
  if (!data) return {warning:remote ? 'Brak wpisów. Otwórz moduł, aby zacząć.' : 'Brak danych lokalnych. Połącz z Dyskiem Google.'};
  return {data,note};
}

function amount(value) {
  if (!Number.isSafeInteger(value)) throw Error('Sprawdź kwotę.');
  return money(value);
}

function line(label,value) {
  return '<div class="metric"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>';
}

function mainValue(label,value) {
  return '<p class="caption">'+esc(label)+'</p><p class="figure">'+amount(value)+'</p>';
}

function notice(message) {
  return '<p class="attention">'+esc(message)+'</p>';
}

function homeSummary(home,loans) {
  db = validate(home);
  effective(db.residents,start).groups.forEach((g,i)=>people[i]=g[0] || 'Rodzina '+(i+1));
  const balances = people.map((name,i)=>({name,value:balance(db,month,i).total}));
  const due = balances.reduce((sum,b)=>sum+Math.max(0,b.value),0);
  let html = mainValue('Do wpłaty na subkonto',due);
  for (const {name,value} of balances) {
    html += line(name,value<0 ? 'Do zwrotu '+amount(-value) : value ? amount(value) : 'Rozliczono');
  }
  if (loans) {
    const cash = cashLedger(home,month,loans.filter(l=>l.borrower==='Dom'));
    html += line('Saldo subkonta',amount(cash.closing));
    if (cash.pending.length) html += notice('Bez daty zapłaty · '+cash.pending.length);
    const check = home.bankChecks?.[month];
    if (check!==undefined && check!==cash.closing) html += notice('Różnica względem banku · '+amount(check-cash.closing));
  } else {
    html += notice('Do obliczenia salda subkonta potrzebne są dane z Pożyczek.');
  }
  if (!isClosed()) {
    const missing = missingBills().map(c=>cats[c]);
    const pending = pendingCategories().map(c=>cats[c]);
    if (missing.length) html += notice('Brak rachunków · '+missing.join(', '));
    if (pending.length) html += notice('Do potwierdzenia · '+pending.join(', '));
  }
  return html;
}

function fundSummaryView(fund) {
  let html = mainValue('Saldo funduszu',fundTotals(fund,month).closing);
  const due = fund.families.map((name,i)=>({name,value:-familyBalance(month,i,fund)})).filter(b=>b.value>0);
  html += line('Składki do uzupełnienia',amount(due.reduce((sum,b)=>sum+b.value,0)));
  for (const {name,value} of due) html += line(name,amount(value));
  return html;
}

function workshopSummary(data) {
  if (month<data.from) return '<p>Rozliczenia od '+esc(periodName(data.from))+'</p>';
  const through = r=>r.m<=month;
  const period = r=>r.m===month;
  const end = fundSum(data.bills,through)-fundSum(data.payments,through);
  return mainValue(end<0?'Nadpłata Kazimierza':'Do zapłaty przez Kazimierza',Math.abs(end))+
    line('Koszty miesiąca',amount(fundSum(data.bills,period)))+
    line('Wpłaty po zwrotach',amount(fundSum(data.payments,period)));
}

function loanSummary(data,fund) {
  const through = row=>row.date.slice(0,7)<=month;
  const borrowers = new Map();
  let debt = 0;
  for (const loan of data.loans.filter(through)) {
    const left = loan.amount-fundSum(loan.payments,through);
    if (!left) continue;
    const name = loan.borrower ?? 'Przemek';
    borrowers.set(name,(borrowers.get(name) || 0)+left);
    debt += left;
  }
  let html = mainValue('Pozostało do spłaty',debt);
  html += fund ? line('Dostępne po pożyczkach',amount(fundTotals(fund,month).closing-debt)) :
    notice('Do obliczenia dostępnych środków potrzebne są dane Czarnocina.');
  for (const [name,value] of borrowers) html += line(name,amount(value));
  return html;
}

function render() {
  const sources = {};
  for (const id of Object.keys(dashboardModules)) {
    try { sources[id] = source(id); }
    catch { sources[id] = {warning:'Sprawdź dane w module.'}; }
  }
  const views = {
    dom: data=>homeSummary(data,sources.pozyczki.data?.loans),
    czarnocin: fundSummaryView,
    ursus: workshopSummary,
    pozyczki: data=>loanSummary(data,sources.czarnocin.data)
  };
  const cards = Object.entries(dashboardModules).map(([id,module])=>{
    const {data,note,warning} = sources[id];
    let body;
    try { body = data ? views[id](data) : '<p class="no-data">'+esc(warning)+'</p>'; }
    catch { body = notice('Nie udało się obliczyć salda. Sprawdź dane w module.'); }
    const href = id+'.html'+(id==='pozyczki'?'':'?m='+month);
    return '<section class="summary"><h2><a href="'+href+'">'+module.name+'<span aria-hidden="true">→</span></a></h2>'+
      body+(note?'<p class="source">'+esc(note)+'</p>':'')+'</section>';
  }).join('');
  let plan = '';
  if (sources.dom.data) {
    try { plan = paymentPlan(sources.dom.data,sources.pozyczki.data?.loans,true); }
    catch { plan = notice('Sprawdź rachunki Domu i pożyczki. Prognoza jest niedostępna.'); }
  }
  $('view').innerHTML = cards+plan;
}
window.addEventListener('storage',event=>{
  if (!event.key || event.key.startsWith('rozliczenia-domowe:')) render();
});
renderMonthPicker();
render();
