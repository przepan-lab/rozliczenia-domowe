'use strict';

let ledgerPerson = 0;
const isWorkshop = () => db.location === 'ursus';
const namesForHistory = () => db.fund ? db.families : isWorkshop() ? ['Kazimierz'] : people;
const periodName = m => new Date(m+'-15T12:00:00').toLocaleDateString('pl-PL',{year:'numeric',month:'long'});
const displayDate = date => date.split('-').reverse().join('.');
const billLabel = b => [expenseNames()[b.c],b.desc].filter(Boolean).join(' · ');

// Dodatnie saldo to należność od osoby, ujemne to kwota do oddania.
function personalLedger(i) {
  const events = [];
  function add(row,label,amount) {
    if (amount && row.m <= month) events.push({m:row.m,date:row.date || '',label,amount});
  }
  if (db.fund) {
    for (let m=baseline; m<=month; m=shiftMonth(m,1)) {
      add({m},'Składka',monthlyDue(i,m));
      if (m==='9999-12') break;
    }
  }
  for (const b of db.bills) {
    if (b.m > month) continue;
    if (db.fund) {
      if (b.offset===i) add(b,'Potrącenie · '+billLabel(b),-b.amount);
    } else if (isWorkshop()) {
      add(b,billLabel(b),b.amount);
    } else {
      const d = detail(db,b);
      add(b,billLabel(b),d.shares[i]);
      if (d.payer===i) add(b,'Opłacono · '+billLabel(b),-b.amount);
    }
  }
  for (const p of db.payments) {
    if (db.fund && p.m < baseline) continue;
    const central = !db.fund && !isWorkshop() && i===1;
    if (!central && !isWorkshop() && p.person!==i) continue;
    const amount = central ? p.amount : -p.amount;
    const label = amount < 0 ? 'Wpłata' : 'Zwrot';
    add(p,central ? (amount>0 ? 'Wpłata · ' : 'Zwrot · ')+people[p.person] : [label,p.desc].filter(Boolean).join(' · '),amount);
  }
  events.sort((a,b) => a.m.localeCompare(b.m) || a.date.localeCompare(b.date));
  let balance = 0;
  for (const e of events) e.balance = balance += e.amount;
  return {events,balance};
}

function balanceText(value) {
  if (!value) return 'Rozliczono';
  return (value>0 ? 'Do wpłaty · ' : 'Do odbioru · ')+money(Math.abs(value));
}

function centralSummary(value) {
  if (!value) return 'Saldo 0,00 zł';
  return (value>0 ? 'Do odzyskania · ' : 'Do oddania · ')+money(Math.abs(value));
}

function centralMonths() {
  const periods = new Map();
  function period(m) {
    if (!periods.has(m)) periods.set(m,{m,bills:[],payments:[],paid:0,cost:0});
    return periods.get(m);
  }
  period(month);
  for (const b of db.bills) {
    if (b.m>month) continue;
    const {payer,shares} = detail(db,b);
    const paid = payer===1 ? b.amount : 0;
    const cost = shares[1];
    if (!paid && !cost) continue;
    const row = period(b.m);
    row.bills.push({label:billLabel(b),date:b.date || '',paid,cost});
    row.paid += paid;
    row.cost += cost;
  }
  for (const p of db.payments) {
    if (p.m<=month) period(p.m).payments.push(p);
  }
  const byDate = (a,b) => a.date.localeCompare(b.date);
  const rows = [...periods.values()].sort((a,b) => a.m.localeCompare(b.m));
  let net = 0;
  for (const row of rows) {
    row.bills.sort(byDate);
    row.payments.sort(byDate);
    row.opening = net;
    net += row.paid-row.cost;
    row.beforeTransfers = net;
    row.transfers = row.payments.map(p => {
      net -= p.amount;
      return {date:p.date,label:(p.amount>0 ? 'Wpłata · ' : 'Zwrot · ')+people[p.person],
        amount:Math.abs(p.amount),net};
    });
    row.end = net;
  }
  return rows.reverse();
}

function centralPeriod(row) {
  const bills = row.bills.map(b => '<tr><td>'+esc(b.label)+
    (b.date ? '<div class="muted">'+displayDate(b.date)+'</div>' : '')+'</td>'+
    num(b.paid)+num(b.cost)+num(b.paid-b.cost)+'</tr>').join('');
  const total = '<tr class="annual-total"><td>Razem</td>'+num(row.paid)+num(row.cost)+num(row.paid-row.cost)+'</tr>';
  const transfers = row.transfers.map(p => '<tr><td>'+displayDate(p.date)+'</td><td>'+esc(p.label)+
    '</td>'+num(p.amount)+'<td>'+centralSummary(p.net)+'</td></tr>').join('');
  const line = (label,value) => '<div class="line"><span>'+label+'</span><strong>'+centralSummary(value)+'</strong></div>';
  return table(['Wydatek','Zapłaciłem','Mój koszt','Do odzyskania'],bills+total)+
    '<div class="chart-note"><p class="muted">Kwota ujemna w ostatniej kolumnie oznacza mój udział do oddania.</p>'+
    line('Z poprzednich miesięcy',row.opening)+line('Przed przelewami',row.beforeTransfers)+'</div>'+
    (transfers ? table(['Data','Przelew','Kwota','Po przelewie'],transfers) :
      '<p class="chart-note muted">Brak przelewów za ten miesiąc.</p>')+
    '<div class="chart-note">'+line('Saldo końcowe',row.end)+'</div>';
}

function centralHistory(selector) {
  const [current,...previous] = centralMonths();
  const heading = '<div class="panelhead"><h3>'+periodName(month)+'</h3>'+copyButton(1)+'</div>';
  const archive = previous.map(row => '<details class="chart-note"><summary>'+periodName(row.m)+
    ' · '+centralSummary(row.end)+'</summary>'+centralPeriod(row)+'</details>').join('');
  return panel('Historia rozrachunków',selector,heading+centralPeriod(current))+
    (archive ? panel('Poprzednie miesiące','',archive) : '');
}

function centralMessage() {
  const [row] = centralMonths();
  const lines = ['Dom · '+periodName(month)+' · '+people[1]];
  if (!isClosed()) lines.push('Rozliczenie wstępne');
  for (const b of row.bills) {
    lines.push(b.label+' · zapłaciłem '+money(b.paid)+', mój koszt '+money(b.cost));
  }
  lines.push('Razem · zapłaciłem '+money(row.paid)+', mój koszt '+money(row.cost));
  lines.push('Z poprzednich miesięcy · '+centralSummary(row.opening));
  lines.push('Przed przelewami · '+centralSummary(row.beforeTransfers));
  for (const p of row.transfers) lines.push(displayDate(p.date)+' · '+p.label+' · '+money(p.amount));
  lines.push('Saldo końcowe · '+centralSummary(row.end));
  return lines.join('\n');
}

function historyView() {
  const names = namesForHistory();
  if (ledgerPerson>=names.length) ledgerPerson=0;
  if (db.fund && month < baseline) {
    return panel('Historia rozrachunków','','<p class="empty">Salda składek liczymy od listopada 2026. Starsze wpłaty znajdziesz w zakładce Składki.</p>');
  }
  const selector = names.length>1 ? sel('ledgerPerson',db.fund?'Rodzina':'Osoba',
    names.map((name,i)=>[i,name]),ledgerPerson) : '<strong>'+esc(names[0])+'</strong>';
  if (!db.fund && !isWorkshop() && ledgerPerson===1) return centralHistory(selector);
  const {events,balance} = personalLedger(ledgerPerson);
  const rows = [...events].reverse().map(e => '<tr><td>'+e.m+
    (e.date ? '<div class="muted">'+displayDate(e.date)+'</div>' : '')+'</td><td>'+esc(e.label)+'</td>'+
    num(e.amount)+num(e.balance)+'</tr>').join('');
  const note = db.fund ? 'Składki od listopada 2026. ' : '';
  const intro = '<div class="chart-note"><strong>'+(db.fund && balance<0 ? 'Nadpłata · '+money(-balance) : balanceText(balance))+'</strong><div class="btns">'+copyButton(ledgerPerson)+'</div><p class="muted">'+
    note+'Stan do '+month+' włącznie. Dodatnie saldo oznacza kwotę do wpłaty, ujemne '+(db.fund?'nadpłatę':'kwotę do odbioru')+'.</p></div>';
  return panel('Historia rozrachunków',selector,intro+(rows ?
    table(['Miesiąc / data','Operacja','Zmiana','Saldo'],rows) : '<p class="empty">Brak operacji w tym okresie.</p>'));
}

document.addEventListener('change',event => {
  if (event.target.id==='ledgerPerson') {
    ledgerPerson = Number(event.target.value);
    render();
  }
});

function copyButton(i) {
  if (db.fund && month < baseline) return '';
  return '<button type="button" data-copy-person="'+i+'">Kopiuj rozliczenie</button>';
}

function settlementMessage(i) {
  if (!db.fund && !isWorkshop() && i===1) return centralMessage();
  const title = db.fund ? 'Czarnocin' : isWorkshop() ? 'Ursus' : 'Dom';
  const {events,balance} = personalLedger(i);
  const items = events.filter(e => e.m===month);
  const prior = balance-items.reduce((sum,e)=>sum+e.amount,0);
  const lines = [title+' · '+periodName(month)+' · '+namesForHistory()[i]];
  if (!db.fund && !isClosed()) lines.push('Rozliczenie wstępne');
  if (prior) lines.push((prior>0 ? 'Zaległość' : 'Nadpłata')+' z poprzednich miesięcy '+money(Math.abs(prior)));
  for (const e of items) lines.push(e.label+'  '+money(e.amount));
  if (balance<0) lines.push((db.fund ? 'Nadpłata ' : 'Do zwrotu ')+money(-balance));
  else lines.push(balance ? 'Do wpłaty '+money(balance) : 'Rozliczono w całości');
  return lines.join('\n');
}

document.addEventListener('click',async event => {
  const button = event.target.closest('[data-copy-person]');
  if (!button) return;
  const message = settlementMessage(Number(button.dataset.copyPerson));
  try {
    await navigator.clipboard.writeText(message);
    button.textContent = 'Skopiowano';
    setTimeout(() => {button.textContent = 'Kopiuj rozliczenie';},1800);
  } catch {
    modal('Rozliczenie do skopiowania','<label>Zaznacz tekst i skopiuj go ręcznie<textarea readonly rows="9" id="messageText">'+
      esc(message)+'</textarea></label>',()=>{},'Gotowe');
    $('messageText').select();
  }
});

function meterUnits(data,c) {
  if (data.fund) return c===4 ? ['kWh'] : [];
  if (data.location==='ursus') return c===0 ? ['kWh'] : [];
  return ({0:['kWh'],1:['kWh'],3:['m³'],4:['kWh','m³']})[c] || [];
}

function validDay(value) {
  return typeof value==='string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
}

function checkUsage(data) {
  for (const b of data.bills) {
    if (b.date && !validDay(b.date)) throw Error('Sprawdź datę rachunku.');
    const usage = b.usage;
    if (usage===undefined) continue;
    if (!usage || !meterUnits(data,b.c).includes(usage.unit) ||
        !Number.isFinite(usage.quantity) || usage.quantity<0 || usage.quantity>1e9) {
      throw Error('Sprawdź ilość i jednostkę zużycia.');
    }
    if ((usage.from || usage.to) && (!validDay(usage.from) || !validDay(usage.to) || usage.to<usage.from)) {
      throw Error('Podaj obie daty okresu w poprawnej kolejności.');
    }
  }
}

function unitPrice(amount,quantity,unit) {
  return quantity ? (amount/100/quantity).toLocaleString('pl-PL',{minimumFractionDigits:2,maximumFractionDigits:4})+' zł/'+unit : '—';
}

function meterFields(original) {
  const date = db.fund ? '' : '<label>Data rachunku (opcjonalna)<input type="date" id="billDate" value="'+esc(original?.date || '')+'"></label>';
  return date+'<div id="meterFields"></div>';
}

function wireMeter(c,amountId,original) {
  const container = $('meterFields');
  const units = meterUnits(db,c);
  $('fields').oninput = null;
  container.innerHTML = '';
  if (!units.length) return;
  const u = original?.c===c ? original.usage : undefined;
  container.innerHTML = '<fieldset><legend>Zużycie (opcjonalnie)</legend>'+
    '<label>Ilość<input id="quantity" type="number" min="0" max="1000000000" step="any" value="'+esc(u?.quantity ?? '')+'"></label>'+
    sel('unit','Jednostka',units.map(unit=>[unit,unit]),u?.unit || units[0])+
    '<label>Okres od<input id="usageFrom" type="date" value="'+esc(u?.from || '')+'"></label>'+
    '<label>Okres do<input id="usageTo" type="date" value="'+esc(u?.to || '')+'"></label>'+
    '<p class="muted" id="unitPrice"></p></fieldset>';
  function updatePrice() {
    const cents = Math.round(Number($(amountId).value)*100);
    $('unitPrice').textContent = 'Koszt z całego rachunku · '+unitPrice(cents,Number($('quantity').value),$('unit').value);
  }
  $('fields').oninput = updatePrice;
  updatePrice();
}

function readMeter(item) {
  if (!db.fund && $('billDate').value) item.date = $('billDate').value;
  if (!meterUnits(db,item.c).length) return;
  const from = $('usageFrom').value;
  const to = $('usageTo').value;
  if ($('quantity').value==='') {
    if (from || to) throw Error('Uzupełnij ilość zużycia.');
    return;
  }
  item.usage = {quantity:Number($('quantity').value),unit:$('unit').value,from,to};
}

function costStructure(year) {
  const sums = expenseNames().map(() => 0);
  const periods = new Set();
  for (const b of db.bills) {
    if (!b.m.startsWith(year+'-')) continue;
    periods.add(b.m);
    sums[b.c] += db.fund || chartScope==='all' ? b.amount : detail(db,b).shares[Number(chartScope)];
  }
  for (let n=1;n<=12;n++) {
    const m = year+'-'+String(n).padStart(2,'0');
    if (m >= (db.from || start) && m <= (db.closedThrough || '')) periods.add(m);
  }
  const total = sums.reduce((a,b)=>a+b,0);
  const rows = sums.map((amount,c)=>({amount,c})).filter(row=>row.amount).sort((a,b)=>b.amount-a.amount)
    .map(({amount,c}) => {
      const percent = 100*amount/total;
      return '<tr><td>'+expenseNames()[c]+'</td><td class="chart-bars"><div class="cost-bar current" style="width:'+
        percent+'%"></div></td><td class="num">'+percent.toLocaleString('pl-PL',{maximumFractionDigits:1})+
        '%</td>'+num(amount)+num(Math.round(amount/periods.size))+'</tr>';
    }).join('');
  const summary = '<p class="chart-note muted">Liczba miesięcy z rachunkami lub zamkniętych · '+periods.size+'</p>';
  const footer = '<tr class="annual-total"><td colspan="3">Razem</td>'+num(total)+num(Math.round(total/(periods.size||1)))+'</tr>';
  return panel('Struktura kosztów · '+year,'',summary+(periods.size ?
    table(['Kategoria','','Udział','Koszt','Średnio / mies.'],rows+footer) : ''));
}

function meterReport(year) {
  const bills = db.bills.filter(b => b.usage && b.m.startsWith(year+'-')).sort((a,b)=>b.m.localeCompare(a.m));
  const title = 'Zużycie mediów · '+year;
  if (!bills.length) return panel(title,'','<p class="empty">Wpisz zużycie przy rachunku, aby zobaczyć koszt jednostkowy.</p>');
  const quantityText = (value,unit) => value.toLocaleString('pl-PL',{maximumFractionDigits:6})+' '+unit;
  const groups = new Map();
  const rows = bills.map(b => {
    const {quantity,unit,from,to} = b.usage;
    const key = b.c+'-'+unit;
    if (!groups.has(key)) groups.set(key,{c:b.c,unit,quantity:0,amount:0});
    const group = groups.get(key);
    group.quantity += quantity;
    group.amount += b.amount;
    const period = from ? displayDate(from)+' – '+displayDate(to) : '—';
    return '<tr><td>'+b.m+'</td><td>'+esc(billLabel(b))+'</td><td>'+period+'</td><td class="num">'+
      quantityText(quantity,unit)+'</td>'+num(b.amount)+'<td class="num">'+unitPrice(b.amount,quantity,unit)+'</td></tr>';
  }).join('');
  const totals = [...groups.values()].map(g=>'<tr><td>'+expenseNames()[g.c]+'</td><td class="num">'+
    quantityText(g.quantity,g.unit)+'</td>'+num(g.amount)+'<td class="num">'+unitPrice(g.amount,g.quantity,g.unit)+'</td></tr>').join('');
  return panel(title,'','<p class="chart-note muted">Pełne kwoty rachunków z wpisanym zużyciem, wraz z opłatami stałymi.</p>'+
    table(['Licznik','Zużycie','Koszt','Średni koszt jednostkowy'],totals)+
    '<details class="chart-note"><summary>Rachunki i okresy zużycia</summary>'+
    table(['Miesiąc','Rachunek','Okres','Zużycie','Kwota','Koszt jednostkowy'],rows)+'</details>');
}
