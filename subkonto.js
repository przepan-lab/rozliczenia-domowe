'use strict';

const loanStorage = 'rozliczenia-domowe:pozyczki:v1';
let loanSnapshot = null;

function updateLoans(snapshot) {
  loanSnapshot = snapshot;
  if (page==='Subkonto') render();
}

window.addEventListener?.('storage',event => {
  if (!event.key || event.key.startsWith(loanStorage)) updateLoans(null);
});
window.addEventListener?.('pageshow',event => {
  if (event.persisted) updateLoans(null);
});

function homeLoans() {
  const local = localStorage.getItem(loanStorage);
  const remote = loanSnapshot;
  let data = JSON.parse(local);
  let note = 'Pożyczki z tego urządzenia';
  if (remote?.data) {
    const base = JSON.parse(localStorage.getItem(loanStorage+':drive-base'));
    if (!local || local===JSON.stringify(remote.data) || (base?.json===local && remote.parents.has(base.id))) {
      data = remote.data;
      note = 'Pożyczki z Dysku Google';
    } else if (base?.id!==remote.id) {
      throw Error('Kopie różnią się. Zsynchronizuj moduł Pożyczki.');
    }
  } else if (remote?.error) {
    note += ' · '+remote.error;
  } else if (!data) {
    note = 'Brak danych o pożyczkach. Połącz Dysk Google lub sprawdź moduł Pożyczki.';
  }
  if (data && (data.location!=='loans' || !Array.isArray(data.loans))) throw Error('Sprawdź kopię pożyczek.');
  return {loans:(data?.loans || []).filter(l=>l.borrower==='Dom'),note,hasLoansData:!!data};
}

// Okres rozliczenia wyznacza udziały, data operacji wyznacza stan konta.
function cashLedger(data,period,loans) {
  let opening = data.openingCash ?? 0;
  let debt = 0;
  const rows = [], pending = [];
  function post(date,label,amount) {
    if (!validDay(date) || !Number.isSafeInteger(amount)) throw Error('Sprawdź daty i kwoty operacji.');
    const m = date.slice(0,7);
    if (m<start || m>period) return;
    if (m<period) opening += amount;
    else rows.push({date,label,amount});
  }
  for (const p of data.payments) {
    post(p.date,(p.amount>0?'Wpłata · ':'Zwrot · ')+people[p.person]+' · za '+p.m,p.amount);
  }
  for (const b of data.bills) {
    if (!detail(data,b).fromBank) continue;
    if (b.paidOn) post(b.paidOn,billLabel(b)+' · za '+b.m,-b.amount);
    else if (b.m<=period) pending.push(b);
  }
  for (const loan of loans) {
    if (loan.date.slice(0,7)<=period) debt += loan.amount;
    post(loan.date,'Pożyczka · '+loan.desc,loan.amount);
    for (const payment of loan.payments) {
      if (payment.date.slice(0,7)<=period) debt -= payment.amount;
      post(payment.date,'Spłata pożyczki · '+loan.desc,-payment.amount);
    }
  }
  rows.sort((a,b)=>a.date.localeCompare(b.date));
  let closing = opening;
  for (const row of rows) row.balance = closing += row.amount;
  return {opening,closing,debt,rows,pending};
}

function subaccount() {
  try {
    const {loans,note,hasLoansData} = homeLoans();
    const {opening,closing,debt,rows,pending} = cashLedger(db,month,loans);
    const bank = db.bankChecks?.[month];
    const line = (name,value) => '<div class="line"><span>'+name+'</span><b>'+money(value)+'</b></div>';
    const summary = line('Saldo na początek miesiąca',opening)+line('Saldo z zapisanych operacji',closing)+
      line('Do oddania Czarnocinowi',debt)+(bank===undefined ? '' :
      line('Stan w banku',bank)+line('Różnica (bank − aplikacja)',bank-closing));
    const missing = pending.length ? panel('Bez daty zapłaty · '+pending.length,'',
      '<p class="chart-note">Te rachunki nie obciążają jeszcze subkonta.</p>'+
      table(['Za miesiąc','Rachunek','Kwota',''],pending.map(b=>'<tr><td>'+b.m+'</td><td>'+
        esc(billLabel(b))+'<div class="muted">'+billStatus(b,detail(db,b))+'</div></td>'+num(b.amount)+'<td>'+action('Zapisz zapłatę','bankDate',b.id)+action('Termin','setDue',b.id)+'</td></tr>').join(''))) : '';
    const operations = rows.map(r=>'<tr><td>'+displayDate(r.date)+'</td><td>'+esc(r.label)+'</td>'+
      num(r.amount)+num(r.balance)+'</tr>').join('');
    return panel('Subkonto Domu',action('Ustaw salda','cashSettings'),' <div class="chart-note">'+summary+
      '<p class="muted">'+esc(note)+' · pożyczający Dom</p></div>')+paymentPlan(db,hasLoansData?loans:null)+missing+
      panel('Operacje według daty','',operations ? table(['Data','Operacja','Kwota','Saldo'],operations) :
        '<p class="empty">Brak operacji w tym miesiącu.</p>');
  } catch (error) {
    return panel('Nie udało się obliczyć salda','','<p class="chart-note">'+esc(error.message)+'</p>');
  }
}

function cashSettings() {
  const bank = db.bankChecks?.[month];
  modal('Salda subkonta',
    inp('initialCash','Stan przed pierwszą operacją 1.11.2026 (zł)','number',((db.openingCash??0)/100).toFixed(2),'step="0.01"')+
    '<label>Stan w banku · '+monthName()+' (opcjonalnie, zł)<input type="number" step="0.01" id="bankCheck" value="'+
    (bank===undefined?'':(bank/100).toFixed(2))+'"></label>',()=>commit(data=>{
      data.openingCash = Math.round(Number($('initialCash').value)*100);
      data.bankChecks ??= {};
      if ($('bankCheck').value==='') delete data.bankChecks[month];
      else data.bankChecks[month] = Math.round(Number($('bankCheck').value)*100);
    }));
}

function paidFields() {
  return '<label class="paid-toggle"><input type="checkbox" id="paid">Zapłacono</label>'+
    inp('paidOn','Data zapłaty','date','','max="'+today()+'"');
}

function wirePaid(b,payer) {
  const check = $('paid'), date = $('paidOn');
  check.checked = b ? detail(db,b).paid : payer!==bankPayer;
  date.value = b?.paidOn || (b && check.checked ? '' : today());
  check.onchange = () => {
    date.disabled = !check.checked;
    date.parentElement.hidden = date.disabled;
  };
  check.onchange();
}

function bankDate(id,markPaid=true) {
  const b = db.bills.find(item=>item.id===id);
  if (!detail(db,b).fromBank) return;
  modal(markPaid?'Zapłata z subkonta':'Termin płatności','<p>'+esc(billLabel(b))+' · '+money(b.amount)+'</p>'+dueField(b)+paidFields(),
    ()=>commit(data=>{
      const item = data.bills.find(item=>item.id===id);
      saveDueDate(item);
      item.paidOn = $('paid').checked ? $('paidOn').value : '';
    }));
  wirePaid(b,bankPayer);
  $('paid').checked = markPaid;
  $('paid').onchange();
}
