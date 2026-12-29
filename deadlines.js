'use strict';

const warsawToday = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'});

function dueField(bill) {
  return '<label>Termin płatności (opcjonalnie)<input type="date" id="dueOn" value="'+esc(bill?.dueOn || '')+'"></label>';
}

function saveDueDate(item) {
  const date = $('dueOn').value;
  if (date) item.dueOn = date;
  else delete item.dueOn;
}

function dueLabel(date,day) {
  if (!date) return 'Bez terminu';
  const label = displayDate(date);
  if (date < day) return 'Po terminie · '+label;
  if (date === day) return 'Dzisiaj · '+label;
  return 'Do '+label;
}

function billStatus(b,d) {
  if (d.paid) return b.paidOn ? 'Zapłacono '+displayDate(b.paidOn) : 'Zapłacono bez daty';
  const day = warsawToday();
  const urgent = b.dueOn && b.dueOn<=day;
  return '<span class="'+(urgent?'urgent':'')+'">'+dueLabel(b.dueOn,day)+'</span>';
}

function forecast(home,loans,day) {
  const upcoming = [], undated = [];
  for (const bill of home.bills) {
    const {paid,fromBank,payer} = detail(home,bill);
    if (paid) continue;
    const entry = {bill,fromBank,payer};
    if (bill.dueOn) upcoming.push(entry);
    else undated.push(entry);
  }
  upcoming.sort((a,b)=>a.bill.dueOn.localeCompare(b.bill.dueOn));
  let available = null;
  if (loans) {
    const ledger = cashLedger(home,day.slice(0,7),loans.filter(l=>l.borrower==='Dom'));
    available = ledger.opening + fundSum(ledger.rows,row=>row.date<=day);
  }
  const periods = [7,14].map(days=>{
    const end = new Date(day+'T00:00:00Z');
    end.setUTCDate(end.getUTCDate()+days);
    const until = end.toISOString().slice(0,10);
    const entries = upcoming.filter(e=>e.bill.dueOn<=until);
    const cost = entries.reduce((sum,e)=>sum+(e.fromBank?e.bill.amount:0),0);
    return {days,until,entries,cost,remaining:available===null?null:available-cost};
  });
  return {available,periods,undated};
}

function paymentPlan(home,loans,onDashboard=false) {
  const day = warsawToday();
  const {available,periods,undated} = forecast(home,loans,day);
  const overdue = periods[0].entries.filter(e=>e.bill.dueOn<day).length;
  const title = '<div class="plan-title"><h2>Płatności Domu</h2><span>Na dziś · '+displayDate(day)+'</span></div>'+
    (overdue?'<p class="urgent">Po terminie · '+overdue+'</p>':'');
  const balanceNote = available===null ? 'Sprawdź dane Pożyczek, aby obliczyć prognozę salda.' :
    'Na subkoncie dziś · '+money(available);
  function entry({bill,fromBank,payer}) {
    const label = esc(billLabel(bill));
    const date = dueLabel(bill.dueOn,day);
    const urgent = bill.dueOn && bill.dueOn<=day;
    let control = '';
    if (onDashboard) control = '<a href="dom.html?m='+bill.m+'">Otwórz Dom</a>';
    else if (fromBank) control = action('Zapisz zapłatę','bankDate',bill.id)+action('Termin','setDue',bill.id);
    else control = action('Rozliczenie','billMonth',bill.m);
    return '<div class="plan-entry"><div><strong>'+label+'</strong><div class="muted">'+esc(payerName(payer))+
      ' · za '+bill.m+'</div><div class="'+(urgent?'urgent':'')+'">'+date+'</div></div>'+
      '<div><strong>'+money(bill.amount)+'</strong>'+control+'</div></div>';
  }
  const sections = periods.map(({days,until,entries,cost,remaining},i)=>{
    const status = remaining===null ? '' : remaining<0 ?
      '<b class="urgent">Brakuje '+money(-remaining)+'</b>' : '<b>Pozostanie '+money(remaining)+'</b>';
    const list = entries.map(entry).join('') || '<p class="muted">Brak rachunków z terminem w tym okresie.</p>';
    return '<details class="horizon"'+(!i && entries.length?' open':'')+'><summary>'+
      '<span>'+days+' dni · do '+displayDate(until)+' ('+entries.length+')</span>'+
      '<span>Z subkonta '+money(cost)+'</span>'+status+'</summary>'+list+'</details>';
  }).join('');
  const unknown = undated.filter(e=>e.fromBank).reduce((sum,e)=>sum+e.bill.amount,0);
  const extra = undated.length ? '<details class="horizon"><summary>Bez terminu ('+undated.length+
    ') · z subkonta poza prognozą '+money(unknown)+'</summary>'+undated.map(entry).join('')+'</details>' : '';
  return '<aside class="payment-plan" data-day="'+day+'">'+title+'<p>'+balanceNote+'</p>'+sections+extra+
    '<p class="muted">Oba okresy obejmują zaległości. Prognoza uwzględnia wyłącznie zapisane rachunki z terminem płatne z subkonta.</p></aside>';
}

// Recalculate after a suspended mobile tab returns on another day.
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) return;
  const plan = document.querySelector('.payment-plan');
  if (plan && plan.dataset.day!==warsawToday()) render();
});
