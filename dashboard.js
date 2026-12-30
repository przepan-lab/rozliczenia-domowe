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

const expenseLabels = {
  dom: cats,
  ursus: ['Prąd','Czynsz','Podatek','Inne'],
  czarnocin: ['Wywóz odpadów','Telefon Orange','Podatek rolny','Ubezpieczenie PZU',
    'Prąd PGE','Olej opałowy','Sprzęt i wyposażenie','Naprawy i remonty','Ogród',
    'Paliwo i materiały eksploatacyjne','Inne','Wypłaty bez opisu']
};

function checkExpenses(id, bills, add) {
  const groups = new Map();
  const totals = new Map();
  const first = shiftMonth(month,-12);
  for (const bill of bills) {
    if (bill.m < first || bill.m > month) continue;
    if (!totals.has(bill.c)) totals.set(bill.c,new Map());
    const series = totals.get(bill.c);
    series.set(bill.m,(series.get(bill.m) || 0)+bill.amount);
    if (bill.m !== month) continue;
    const desc = (bill.desc || '').trim().toLowerCase().replace(/\s+/g,' ');
    const signature = JSON.stringify([bill.c,bill.amount,bill.date || '',desc]);
    if (!groups.has(signature)) groups.set(signature,{bill,count:0});
    groups.get(signature).count++;
  }
  for (const {bill,count} of groups.values()) {
    if (count < 2) continue;
    const label = expenseLabels[id][bill.c];
    add(id,'Możliwy duplikat',label+' · '+count+' × '+amount(bill.amount)+
      (bill.date?' · '+displayDate(bill.date):'')+(bill.desc?' · '+bill.desc:''));
  }
  for (const [category,series] of totals) {
    const total = series.get(month);
    series.delete(month);
    if (!total || series.size < 3) continue;
    const history = [...series.values()].sort((a,b)=>a-b);
    const mid = Math.floor(history.length/2);
    const median = history.length%2 ? history[mid] : (history[mid-1]+history[mid])/2;
    if (total >= 1.5*median && median>0) {
      add(id,'Wysoki wydatek',expenseLabels[id][category]+' · '+amount(total)+
        ' · mediana '+amount(Math.round(median))+' ('+history.length+' mies.)');
    }
  }
}

function checkAvailableBalance(data,fund,compare,notes) {
  const bank = data.bank;
  if (!bank || bank.date.slice(0,7)!==month) {
    notes.push('Pożyczki · brak salda z banku w tym miesiącu');
    return;
  }
  if (!fund) {
    notes.push('Pożyczki · brak salda funduszu');
    return;
  }
  const lastDay = new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10);
  const rows = [...fund.bills,...fund.interest,...fund.payments];
  if (bank.date<lastDay && rows.some(r=>r.m===month && !r.date && r.offset===undefined)) {
    notes.push('Pożyczki · wpisy bez daty uniemożliwiają porównanie w trakcie miesiąca');
    return;
  }
  const onDate = r=>r.m!==month || !r.date || r.date<=bank.date;
  const balanceOnDate = fundTotals({
    payments:fund.payments.filter(onDate),
    bills:fund.bills.filter(onDate),
    interest:fund.interest.filter(onDate)
  },month).closing;
  const debt = data.loans.filter(l=>l.date<=bank.date).reduce((sum,l)=>
    sum+l.amount-fundSum(l.payments,p=>p.date<=bank.date),0);
  compare('pozyczki',bank.amount,balanceOnDate-debt,'Po pożyczkach · '+displayDate(bank.date));
}

function settlementChecks(sources) {
  const issues = [];
  const notes = [];
  const previous = shiftMonth(month,-1);
  const loans = sources.pozyczki.invalid ? null : sources.pozyczki.data?.loans;
  const fund = sources.czarnocin.invalid ? null : sources.czarnocin.data;
  const add = (id,title,detail) => issues.push({id,title,detail});
  const compare = (id,bank,book,label) => {
    if (bank == null) {
      notes.push(dashboardModules[id].name+' · brak salda z banku');
    } else if (bank !== book) {
      add(id,'Różnica salda',label+' · bank '+amount(bank)+' · ewidencja '+amount(book)+
        ' · różnica '+amount(bank-book));
    }
  };
  function checkDue(id,name,owed,prior) {
    if (owed <= 0 || month>current) return;
    const overdue = month<current ? owed : Math.min(owed,Math.max(0,prior));
    if (overdue) add(id,'Zaległa wpłata',name+' · '+amount(overdue));
    if (owed>overdue) add(id,'Bieżąca wpłata',name+' · '+amount(owed-overdue));
  }
  for (const [id,source] of Object.entries(sources)) {
    const data = source.data;
    const name = dashboardModules[id].name;
    if (!data || source.invalid) {
      notes.push(name+' · brak danych do kontroli');
      continue;
    }
    const before = issues.length;
    try {
      if (id !== 'pozyczki') checkExpenses(id,data.bills,add);
      if (id === 'dom') {
        people.forEach((person,i)=>{
          const b = balance(data,month,i);
          checkDue(id,person,b.total,b.prior-b.transfer-b.paid);
        });
        if (loans) {
          const ledger = cashLedger(data,month,loans.filter(l=>l.borrower==='Dom'));
          compare(id,data.bankChecks?.[month],ledger.closing,'Subkonto');
        } else notes.push('Dom · do kontroli subkonta potrzebne są Pożyczki');
      }
      if (id === 'ursus' && month>=data.from) {
        const paid = fundSum(data.payments,p=>p.m<=month);
        const due = through => fundSum(data.bills,b=>b.m<=through)-paid;
        checkDue(id,'Kazimierz',due(month),due(previous));
      }
      if (id === 'czarnocin') {
        data.families.forEach((family,i)=>{
          const owed = -familyBalance(month,i,data);
          checkDue(id,family,owed,owed-monthlyDue(i,month,data));
        });
        compare(id,data.bank?.[month],fundTotals(data,month).closing,'Fundusz przed pożyczkami');
      }
      if (id === 'pozyczki') {
        const through = r=>r.date.slice(0,7)<=month;
        for (const loan of data.loans.filter(through)) {
          const left = loan.amount-fundSum(loan.payments,through);
          if (left>0) add(id,'Do spłaty',(loan.borrower || 'Przemek')+' · '+amount(left)+
            ' · '+displayDate(loan.date)+' · '+loan.desc);
        }
        checkAvailableBalance(data,fund,compare,notes);
      }
    } catch {
      issues.length = before;
      notes.push(name+' · niepełna kontrola, sprawdź wpisy');
    }
  }
  const rows = issues.map(({id,title,detail})=>{
    const href = id+'.html'+(id==='pozyczki'?'':'?m='+month);
    return '<a href="'+href+'"><span><strong>'+esc(title)+'</strong> · '+dashboardModules[id].name+
      '<small>'+esc(detail)+'</small></span><span aria-hidden="true">→</span></a>';
  }).join('');
  const summary = issues.length ? 'Do sprawdzenia · '+issues.length :
    notes.length ? 'Kontrola częściowa' : 'Brak uwag';
  return '<details class="checks'+(issues.length?' flagged':'')+'" '+(issues.length?'open':'')+'><summary>Kontrola rozliczeń <span>'+
    summary+'</span></summary>'+rows+
    (notes.length?'<p>'+notes.map(esc).join('<br>')+'</p>':'')+
    '<p>Duplikaty mają tę samą kategorię, kwotę, datę i opis w miesiącu. Wysoki wydatek oznacza wzrost o co najmniej 50% względem mediany wydatków w kategorii z ostatnich 12 miesięcy. Potrzebne są co najmniej 3 miesiące z wydatkiem.</p></details>';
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
    catch { sources[id].invalid = true; body = notice('Nie udało się obliczyć salda. Sprawdź dane w module.'); }
    const href = id+'.html'+(id==='pozyczki'?'':'?m='+month);
    return '<section class="summary"><h2><a href="'+href+'">'+module.name+'<span aria-hidden="true">→</span></a></h2>'+
      body+(note?'<p class="source">'+esc(note)+'</p>':'')+'</section>';
  }).join('');
  let plan = '';
  if (sources.dom.data) {
    try { plan = paymentPlan(sources.dom.data,sources.pozyczki.data?.loans,true); }
    catch { plan = notice('Sprawdź rachunki Domu i pożyczki. Prognoza jest niedostępna.'); }
  }
  $('view').innerHTML = cards+settlementChecks(sources)+plan;
}
window.addEventListener('storage',event=>{
  if (!event.key || event.key.startsWith('rozliczenia-domowe:')) render();
});
renderMonthPicker();
render();
