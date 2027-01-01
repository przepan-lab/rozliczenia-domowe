'use strict';

const key = 'rozliczenia-domowe:czarnocin:v1';
const backupPrefix = 'Czarnocin-';
const start = '2021-04';
const baseline = '2026-11';
const offsetStart = '2026-12';
const categories = ['Wywóz odpadów','Telefon Orange','Podatek rolny','Ubezpieczenie PZU',
  'Prąd PGE','Olej opałowy','Sprzęt i wyposażenie','Naprawy i remonty','Ogród',
  'Paliwo i materiały eksploatacyjne','Inne','Wypłaty bez opisu'];
const types = {payments:'Wpłata', bills:'Wydatek', interest:'Odsetki'};
const tabs = ['Podsumowanie','Składki','Wydatki','Historia','Analizy','Ustawienia'];
const empty = () => ({
  fund:'czarnocin', version:1, families:Array.from({length:5}, (_,i) => 'Rodzina ' + (i+1)),
  rates:[{m:baseline, amount:20000}], payments:[], bills:[], interest:[], bank:{}
});
const warsawDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Europe/Warsaw', year:'numeric', month:'2-digit', day:'2-digit'
}).format(new Date());
let month = warsawDate.slice(0,7), page = tabs[0], saveForm;
if (month < start) month = start;
let raw = localStorage.getItem(key);
let db = empty();
try {
  if (raw) db = validate(JSON.parse(raw));
} catch {
  alert('Błąd odczytu danych Czarnocina. Wczytaj poprawną kopię.');
}

function validate(data) {
  const validMonth = m => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) && m >= start;
  const amount = n => Number.isSafeInteger(n) && Math.abs(n) <= 1e11;
  function requireValid(ok) {
    if (!ok) throw Error('Wybierz prawidłowy plik JSON Czarnocina.');
  }
  requireValid(data?.fund === 'czarnocin' && data.version === 1);
  requireValid(Array.isArray(data.families) && data.families.length > 0 &&
    data.families.every(name => typeof name === 'string' && name.trim()));
  requireValid(Array.isArray(data.rates) && data.rates[0]?.m === baseline);
  data.rates.forEach((r,i) => requireValid(validMonth(r.m) && (!i || data.rates[i-1].m < r.m)
    && amount(r.amount) && r.amount >= 0));
  requireValid(data.bank && typeof data.bank === 'object' && !Array.isArray(data.bank));
  for (const [m,value] of Object.entries(data.bank)) requireValid(validMonth(m) && amount(value));
  if (data.memberships !== undefined) {
    requireValid(Array.isArray(data.memberships) && data.memberships.length === data.families.length);
    for (const member of data.memberships) {
      requireValid(Array.isArray(member.periods) && member.periods.length > 0 && Array.isArray(member.rates));
      member.periods.forEach(({from,to},i,periods) => {
        requireValid(validMonth(from) && from >= baseline && (!i || periods[i-1].to < from));
        requireValid(to === undefined || (validMonth(to) && to >= from));
      });
      member.rates.forEach((rate,i,rates) => {
        requireValid(validMonth(rate.m) && rate.m >= member.periods[0].from && (!i || rates[i-1].m < rate.m));
        requireValid(rate.amount === null || (amount(rate.amount) && rate.amount >= 0));
      });
    }
  } else requireValid(data.families.length === 5);
  function checkFunding(row) {
    if (row.offset !== undefined) {
      requireValid(row.m >= offsetStart && Number.isInteger(row.offset) && !!data.families[row.offset] &&
        row.refund === undefined && !row.recipient);
    }
    if (row.refund !== undefined) requireValid(Number.isInteger(row.refund) && !!data.families[row.refund]);
  }
  for (const type of Object.keys(types)) {
    const rows = data[type];
    requireValid(Array.isArray(rows) && new Set(rows.map(r => r.id)).size === rows.length);
    for (const r of rows) {
      requireValid(typeof r.id === 'string' && r.id && validMonth(r.m) && amount(r.amount) && r.amount > 0);
      requireValid(!r.date || (typeof r.date === 'string' && r.date.startsWith(r.m + '-') && /^\d{4}-\d\d-\d\d$/.test(r.date)));
      if (type === 'payments') requireValid(Number.isInteger(r.person) && !!data.families[r.person]);
      if (type === 'bills') checkFunding(r);
      if (type === 'bills') requireValid(Number.isInteger(r.c) && !!categories[r.c] &&
        typeof r.desc === 'string' && typeof r.recipient === 'string');
    }
  }
  validateSchedules(data,validMonth,categories.length);
  checkUsage(data);
  for (const plan of data.schedules || []) checkFunding(plan);
  if (data.omitted !== undefined) {
    requireValid(data.omitted && typeof data.omitted === 'object' && !Array.isArray(data.omitted));
    for (const [m,list] of Object.entries(data.omitted)) {
      requireValid(validMonth(m) && Array.isArray(list) && list.every(c=>Number.isInteger(c) && categories[c]));
    }
  }
  return data;
}

function save(data) {
  if (localStorage.getItem(key) !== raw) throw Error('Dane zmieniły się w innej karcie. Odśwież stronę.');
  const json = JSON.stringify(validate(data));
  localStorage.setItem(key,json);
  db = data;
  raw = json;
  render();
  window.dispatchEvent(new Event('settlementchange'));
}

function commit(change) {
  const next = structuredClone(db);
  change(next);
  save(next);
}

function fundSummary(data) {
  return data.payments.length + ' wpłat, ' + data.bills.length + ' wydatków, odsetki · ' + data.interest.length;
}

function familyOptions(selected) {
  const options = [];
  db.families.forEach((name,i) => {
    const member = memberAt(i);
    if (i !== selected && member.periods[0].from > month && !(month < baseline && i < 5)) return;
    const inactive = month >= baseline && !activeAt(i,month);
    options.push([i,name+(inactive ? ' (nieaktywna)' : '')]);
  });
  return options;
}

// The original import uses the third family for the Orange subscription.
function fundPlan(c,period,saved) {
  if (c !== 1 || period < offsetStart || saved?.mode === 'optional' ||
      saved?.offset !== undefined || saved?.refund !== undefined || saved?.bankOnly) {
    return saved ?? {mode:'optional'};
  }
  const original = latestBill(1,baseline);
  if (original?.m !== baseline) return saved ?? {mode:'optional'};
  return {mode:'fixed',m:offsetStart,amount:original.amount,...saved,offset:2};
}

function fundingLabel(item) {
  if (item.offset !== undefined) return 'Potrącenie · '+esc(db.families[item.offset]);
  if (item.refund !== undefined) return 'Zwrot z konta · '+esc(db.families[item.refund]);
  return item.recipient ? 'Odbiorca · '+esc(item.recipient) : '';
}

function fundingValue(item) {
  if (item.offset !== undefined) return 'offset:'+item.offset;
  if (item.refund !== undefined) return 'refund:'+item.refund;
  return 'bank';
}

function fundingField(item) {
  const options = [['bank','Z konta Czarnocina']];
  for (const [i,name] of familyOptions(item.offset ?? item.refund)) options.push(['offset:'+i,'Potrącenie ze składki · '+name]);
  for (const [i,name] of familyOptions(item.offset ?? item.refund)) options.push(['refund:'+i,'Zwrot wykonany z konta · '+name]);
  return sel('funding','Sposób finansowania',options,fundingValue(item));
}

function fundingData(value) {
  const [kind,i] = value.split(':');
  if (kind === 'offset') return {offset:Number(i)};
  if (kind === 'refund') return {refund:Number(i)};
  return {bankOnly:true};
}

function deductions(m,i,data=db) {
  return fundSum(data.bills,b => b.m === m && b.offset === i);
}

function suggestPayment() {
  const i = Number($('person').value);
  const pending = pendingCategories().map(c => schedule(c));
  const planned = fundSum(pending,r => r.offset === i);
  const due = Math.max(0,-familyBalance(month,i)-planned);
  $('amount').value = due ? (due/100).toFixed(2) : '';
  $('paymentHint').textContent = month < baseline ? '' : 'Do wpłaty z uwzględnieniem salda · '+money(due)+
    (planned ? '. Uwzględniono '+money(planned)+' potrąceń oczekujących na potwierdzenie. Potwierdź wydatki, aby rozliczyć składkę.' : '');
}

function totals(m) {
  return fundTotals(db,m);
}

function button(label,task,id='') {
  return '<button type="button" data-task="'+task+'" data-id="'+esc(id)+'">'+label+'</button>';
}

function familiesTable() {
  const t = totals(month);
  const rows = db.families.map((name,i) => {
    const paid = fundSum(db.payments,r => r.m===month && r.person===i);
    const balance = familyBalance(month,i);
    const active = activeAt(i,month);
    const offset = deductions(month,i);
    if (!active && !paid && !balance && !offset && (month >= baseline || i >= 5)) return '';
    const state = balance < 0 ? 'Zaległość' : balance > 0 ? 'Nadpłata' : 'Rozliczono';
    const result = month < baseline ? '—' : state + (balance ? ' · '+money(Math.abs(balance)) : '');
    const charges = month < baseline ? '' : num(monthlyDue(i,month))+num(offset);
    const status = !active && month >= baseline ? '<div class="muted">Nieaktywna</div>' : '';
    return '<tr><td>'+esc(name)+status+'</td>'+charges+num(paid)+'<td class="'+(balance<0?'danger':'')+'">'+result+'</td></tr>';
  });
  const headers = month < baseline ? ['Rodzina','Wpłacono','Saldo narastająco'] :
    ['Rodzina','Składka','Potrącenia','Wpłacono','Saldo narastająco'];
  if (month >= baseline) {
    const balance = db.families.reduce((total,_,i) => total+familyBalance(month,i),0);
    rows.push('<tr class="annual-total"><td>Razem</td>'+num(totalDue(month))+
      num(t.offsets)+num(t.payments)+num(balance)+'</tr>');
  }
  return panel('Składki',button('Dodaj wpłatę','payments'),table(headers,rows.join('')) +
    '<p class="chart-note muted">'+(month < baseline ? 'Archiwum wpłat. Salda rodzin wyzerowano na 31.10.2026.' :
    'Składka domyślna · '+money(rateAt(month)))+'</p>');
}

function ledger(type) {
  const items = db[type].filter(r=>r.m===month).sort((a,b)=>(a.date||'').localeCompare(b.date||''));
  const rows = items.map(r => {
    let label = 'Odsetki bankowe';
    if (type === 'payments') label = esc(db.families[r.person]);
    if (type === 'bills') label = categories[r.c] +
      (fundingLabel(r) ? '<div>'+fundingLabel(r)+'</div>' :
        (schedule(r.c).offset !== undefined ? '<div>Z konta Czarnocina</div>' : '')) +
      '<div class="muted">'+esc(r.desc)+'</div>';
    return '<tr><td>'+esc(r.date || r.m)+'</td><td>'+label+'</td>'+num(r.amount)+
      '<td>'+button('Edytuj',type,r.id)+'</td></tr>';
  });
  const title = {bills:'Wydatki',payments:'Historia wpłat',interest:'Odsetki bankowe'}[type];
  const add = type==='payments' ? '' : button(type==='bills'?'Dodaj wydatek':'Dodaj odsetki',type);
  const copy = type==='bills' && db.bills.some(b => b.m===shiftMonth(month,-1))
    ? button('Skopiuj z poprzedniego miesiąca','copyExpense') : '';
  return panel(title,copy ? '<div class="btns">'+add+copy+'</div>' : add,rows.length ? table(['Data','Opis','Kwota',''],rows.join('')) :
    '<p class="empty">Brak wpisów w tym miesiącu.</p>');
}

function overview() {
  const t = totals(month);
  const bank = db.bank[month];
  const card = (name,value,caption) => '<div class="card"><h3>'+name+'</h3><div class="amount">'+
    money(value)+'</div><p class="muted">'+caption+'</p></div>';
  return '<div class="cards">'+card('Saldo funduszu',t.closing,'Na początku · '+money(t.opening))+
    card('Wpływy',t.payments+t.interest,'W tym odsetki · '+money(t.interest))+
    card('Wydatki',t.bills,(t.offsets ? 'Z konta · '+money(t.outflow)+'<br>Potrącenia · '+money(t.offsets)+'<br>' : '')+button('Dodaj wydatek','bills'))+'</div>'+
    panel('Saldo w banku',button(bank===undefined?'Porównaj':'Zmień','bank'),
      '<p class="chart-note">'+(bank===undefined?'Wpisz saldo z banku, aby sprawdzić zgodność.':
      money(bank)+' · Różnica względem ewidencji '+money(bank-t.closing))+'</p>')+
    familiesTable()+ledger('interest');
}

function analytics() {
  const year = month.slice(0,4);
  return costStructure(year)+meterReport(year);
}

function editMember(i,change) {
  commit(data => {
    data.memberships ??= data.families.map(() => newMember(baseline));
    change(data.memberships[i],data);
  });
}

function memberMonth(id,label,min,value) {
  return inp(id,label,'month',value < min ? min : value,'min="'+min+'" max="9999-12"');
}

function editFamilyRate(i) {
  const adding = i === undefined;
  const min = adding ? baseline : memberAt(i).periods[0].from;
  const date = month < min ? min : month;
  const amount = adding ? null : individualRate(i,date);
  const name = adding ? '<label>Nazwa rodziny<input required id="newName" maxlength="120"></label>' : '';
  modal(adding ? 'Dodaj rodzinę' : 'Składka · '+db.families[i],name+
    memberMonth('effectiveFrom',adding ? 'Pierwszy miesiąc składkowy' : 'Obowiązuje od',min,date)+
    sel('rateMode','Składka',[['default','Według stawki domyślnej'],['custom','Indywidualna']],amount === null ? 'default' : 'custom')+
    amountInput(amount ?? rateAt(date),'0')+
    '<p class="muted">Stawka indywidualna obowiązuje także po powrocie, do kolejnej zmiany.</p>',() => {
      const m = $('effectiveFrom').value;
      const custom = $('rateMode').value === 'custom';
      const rate = {m,amount:custom ? Math.round(100*Number($('amount').value)) : null};
      editMember(i,(member,data) => {
        if (adding) {
          const label = $('newName').value.trim();
          if (!label || data.families.some(n => n.trim().toLowerCase() === label.toLowerCase())) {
            throw Error('Wpisz nową, unikalną nazwę rodziny.');
          }
          member = newMember(m);
          data.families.push(label);
          data.memberships.push(member);
          if (!custom) return;
        }
        member.rates = member.rates.filter(r => r.m !== m).concat(rate).sort((a,b) => a.m.localeCompare(b.m));
      });
    });
  function toggle() {
    const field = $('amount');
    field.disabled = $('rateMode').value === 'default';
    field.parentElement.hidden = field.disabled;
  }
  $('rateMode').onchange = toggle;
  toggle();
}

function membershipChange(i,restore) {
  const last = memberAt(i).periods.at(-1);
  const min = restore ? shiftMonth(last.to,1) : last.from;
  const title = restore ? 'Przywróć rodzinę' : 'Dezaktywuj rodzinę';
  const label = restore ? 'Pierwszy miesiąc po powrocie' : 'Ostatni miesiąc składkowy (włącznie)';
  modal(title+' · '+db.families[i],memberMonth('boundary',label,min,month)+
    '<p class="muted">Wpłaty, potrącenia i saldo przechodzą na kolejne miesiące.</p>',() => {
      const m = $('boundary').value;
      editMember(i,member => {
        if (restore) member.periods.push({from:m});
        else member.periods.at(-1).to = m;
      });
    },title);
}

function familySettings() {
  const rows = db.families.map((name,i) => {
    const member = memberAt(i);
    const last = member.periods.at(-1);
    const history = member.periods.map(p => '<div>Od '+p.from+(p.to ? ' do '+p.to : '')+'</div>').join('');
    const rates = member.rates.map(r => '<div>'+r.m+' · '+(r.amount === null ? 'Stawka domyślna' : money(r.amount))+'</div>').join('');
    const status = month < member.periods[0].from ? 'Od '+member.periods[0].from :
      activeAt(i,month) ? money(monthlyDue(i,month))+(individualRate(i,month) === null ? ' · domyślna' : ' · indywidualna') : 'Nieaktywna';
    const action = last.to ? button('Przywróć','resume',i) : button('Dezaktywuj','pause',i);
    const end = last.to && last.to >= month ? '<br>Ostatnia składka · '+last.to : '';
    return '<div class="check-line family"><div><strong>'+esc(name)+'</strong><br>'+status+end+
      '<details><summary>Historia</summary>'+history+rates+'</details></div>'+
      '<div class="btns">'+button('Składka','familyRate',i)+action+'</div></div>';
  });
  return panel('Rodziny','<div class="btns">'+button('Dodaj rodzinę','newFamily')+button('Zmień nazwy','names')+'</div>',
    '<div class="chart-note">'+rows.join('')+'</div>');
}

function settings() {
  return familySettings()+recurringSettings()+
    panel('Składka domyślna',button('Ustaw stawkę','rate'),table(['Od miesiąca','Kwota'],
      db.rates.map(r=>'<tr><td>'+r.m+'</td>'+num(r.amount)+'</tr>').join(''))+
      '<p class="chart-note muted">Salda składek liczymy od listopada 2026. Wcześniejsze wpłaty wchodzą do salda konta.</p>');
}

function render() {
  $('nav').innerHTML = tabs.map((name,i)=>'<button data-task="tab" data-id="'+i+'" class="'+(page===name?'active':'')+'">'+name+'</button>').join('');
  $('heading').textContent = new Date(month+'-15T12:00:00').toLocaleDateString('pl-PL',{year:'numeric',month:'long'});
  const views = [overview,()=>familiesTable()+ledger('payments'),()=>ledger('bills'),historyView,analytics,settings];
  const intro = raw ? '' : '<div class="period-bar"><span>Na pierwszym urządzeniu wczytaj historię. Na kolejnych połącz się z Dyskiem Google.</span>'+button('Importuj JSON','import')+'</div>';
  $('view').innerHTML = intro + (tabs.indexOf(page)<3 ? pendingPanel() : '') + views[tabs.indexOf(page)]();
}

function amountInput(value,minimum='0.01') {
  return inp('amount','Kwota (zł)','number',value===undefined?'':value/100,'step="0.01" min="'+minimum+'"');
}

function entry(type,id,draft) {
  const row = id ? db[type].find(r=>r.id===id) : undefined;
  const source = row ?? draft;
  const date = row ? row.date || '' : today().startsWith(month) ? today() : '';
  let fields = '<label>Data operacji (opcjonalna)<input type="date" id="date" value="'+esc(date)+
    '" min="'+month+'-01" max="'+new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10)+'"></label>';
  if (type==='payments') fields += sel('person','Rodzina',familyOptions(row?.person),row?.person);
  if (type==='bills') {
    fields += sel('category','Kategoria',categories.map((n,i)=>[i,n]),source?.c) + fundingField(source ?? schedule(0)) +
      '<label>Opis<textarea id="description">'+esc(source?.desc||'')+'</textarea></label>'+
      '<label>Odbiorca zwrotu (opcjonalnie)<input id="recipient" value="'+esc(source?.recipient||'')+'"></label>';
  }
  fields += amountInput(source?.amount);
  if (type==='bills') fields += meterFields(row)+scopeControl();
  if (type==='payments' && !row) fields += '<p id="paymentHint" class="muted"></p>';
  if (row) fields += '<button type="button" id="remove" class="danger">Usuń wpis</button>';
  modal(types[type]+' · '+month,fields,()=>{
    const item = {id:id||crypto.randomUUID(),m:month,amount:Math.round(100*Number($('amount').value))};
    if ($('date').value) item.date = $('date').value;
    if (type==='payments') item.person = Number($('person').value);
    if (type==='bills') {
      item.c = Number($('category').value);
      readMeter(item);
      item.desc = $('description').value.trim();
      Object.assign(item,fundingData($('funding').value));
      if (item.offset !== undefined && month < offsetStart) throw Error('Potrącenia są dostępne od grudnia 2026.');
      item.recipient = item.bankOnly ? $('recipient').value.trim() : '';
    }
    commit(d=>{
      if (type==='bills') {
        saveScheduleChoice(d,item,row,$('scope').disabled?'once':$('scope').value);
        if (d.omitted?.[month]) d.omitted[month]=d.omitted[month].filter(c=>c!==item.c);
      }
      d[type]=d[type].filter(r=>r.id!==id);
      d[type].push(item);
    });
  });
  if (type==='payments' && !row) {
    $('person').onchange = suggestPayment;
    suggestPayment();
  }
  if (type==='bills') {
    const funding = $('funding');
    funding.onchange = () => { $('recipient').parentElement.hidden = funding.value !== 'bank'; };
    let suggestedAmount = '';
    $('category').onchange = () => {
      const c = Number($('category').value);
      const plan = schedule(c);
      const keepSource = source?.c === c && (row || source.m >= offsetStart || !source.m);
      funding.value = fundingValue(keepSource ? source : plan);
      funding.onchange();
      if (!row && !draft && $('amount').value === suggestedAmount) {
        suggestedAmount = scheduledNow(plan) && plan.amount ? (plan.amount/100).toFixed(2) : '';
        $('amount').value = suggestedAmount;
      }
      wireMeter(c,'amount',row);
      wireScope('category','amount',row);
    };
    $('category').onchange();
  }
  if (row) $('remove').onclick = () => {
    if (!confirm('Usunąć wpis na '+money(row.amount)+'?')) return;
    try {
      commit(d=>{d[type]=d[type].filter(r=>r.id!==id)});
      $('dialog').close();
    } catch (error) { $('error').textContent = error.message; }
  };
}

document.addEventListener('click', event => {
  const target = event.target.closest('[data-task]');
  if (!target) return;
  const {task,id} = target.dataset;
  if (task==='tab') {page=tabs[Number(id)];render();}
  if (task==='import') $('file').click();
  if (Object.hasOwn(types,task)) entry(task,id);
  if (task==='copyExpense') {
    const bills = db.bills.filter(b => b.m===shiftMonth(month,-1));
    const choices = bills.map((b,i) => [i,categories[b.c]+' · '+money(b.amount)+' '+b.desc]);
    modal('Skopiuj wydatek',sel('sourceBill','Wydatek',choices,0),() => {
      const draft = bills[Number($('sourceBill').value)];
      setTimeout(() => entry('bills','',draft),0);
    },'Dalej');
  }
  if (task==='bank') modal('Saldo bankowe · '+month,amountInput(db.bank[month],'-1000000000'),()=>{
    commit(d=>{d.bank[month]=Math.round(100*Number($('amount').value))});
  });
  if (task==='newFamily') editFamilyRate();
  if (task==='familyRate') editFamilyRate(Number(id));
  if (task==='pause' || task==='resume') membershipChange(Number(id),task==='resume');
  if (task==='names') modal('Nazwy rodzin',db.families.map((n,i)=>inp('family'+i,'Rodzina '+(i+1),'text',n)).join(''),()=>{
    commit(d=>{d.families=d.families.map((n,i)=>$('family'+i).value.trim())});
  });
  if (task==='rate') modal('Składka na rodzinę',inp('from','Od miesiąca','month',month<baseline?baseline:month,'min="2026-11"')+
    amountInput(rateAt(month<baseline?baseline:month),'0'),()=>{
    const rate = {m:$('from').value,amount:Math.round(100*Number($('amount').value))};
    commit(d=>{d.rates=d.rates.filter(r=>r.m!==rate.m).concat(rate).sort((a,b)=>a.m.localeCompare(b.m))});
  });
});

function importBackup(data) {
    validate(data);
    if (confirm((raw?'Zastąpić bieżące dane Czarnocina? ':'Wczytać historię Czarnocina? ')+fundSummary(data))) save(data);
}

renderMonthPicker();
render();

function fundSheet(data, [family] = []) {
  const end = [...data.payments,...data.bills,...data.interest].reduce((last,r)=>r.m>last?r.m:last,month);
  const periods = [];
  for (let m=start; m<=end; m=shiftMonth(m,1)) {
    if (periods.length>=16383) throw Error('Historia przekracza limit kolumn w Excelu.');
    periods.push(m);
    if (m==='9999-12') break;
  }
  const lines = [];
  function line(label,values,header=false) {
    const n = lines.length+1;
    const cells = [label,...values].map((v,i)=>{
      const ref = columnName(i+1)+n;
      if (typeof v==='number') return '<c r="'+ref+'" s="2"><v>'+v/100+'</v></c>';
      return '<c r="'+ref+'" s="'+(header?1:0)+'" t="inlineStr"><is><t>'+xEsc(v)+'</t></is></c>';
    });
    lines.push('<row r="'+n+'">'+cells.join('')+'</row>');
  }
  const all = periods.map(m => fundTotals(data,m));
  const paid = (m,i) => fundSum(data.payments,r => r.person === i && r.m === m);
  function familyRows(title,calculate) {
    line(title,periods,true);
    data.families.forEach((name,i) => line(name,periods.map(m => calculate(m,i,data))));
  }

  if (family === undefined) {
    familyRows('Czarnocin · wpłaty',paid);
    familyRows('Potrącenia ze składek',deductions);
    familyRows('Należne składki od XI 2026',(m,i) => monthlyDue(i,m,data));
    line('Razem należne składki',periods.map(m => totalDue(m,data)));
    familyRows('Saldo składek od XI 2026',familyBalance);
  } else {
    line('Czarnocin · '+data.families[family],periods,true);
    line('Wpłaty rodziny na konto',periods.map(m => paid(m,family)));
    line('Potrącenia rodziny',periods.map(m => deductions(m,family,data)));
    line('Razem zaliczono na składki',periods.map(m => paid(m,family)+deductions(m,family,data)));
    line('Należna składka od XI 2026',periods.map(m => monthlyDue(family,m,data)));
    line('Saldo składek od XI 2026 (− zaległość)',periods.map(m => familyBalance(m,family,data)));
  }
  line('Wspólny fundusz · zł',periods,true);
  line('Saldo na początek miesiąca',all.map(t => t.opening));
  line('Wpłaty wszystkich rodzin na konto',all.map(t => t.payments));
  line('Odsetki',all.map(t => t.interest));
  line('Wypłaty z konta',all.map(t => t.outflow));
  line('Saldo na koniec miesiąca',all.map(t => t.closing));
  line('Wydatki funduszu · zł',periods,true);
  categories.forEach((name,i) => line(name,periods.map(m => fundSum(data.bills,r => r.c === i && r.m === m))));
  line('Łączne wydatki',all.map(t => t.bills));
  line('W tym potrącenia ze składek',all.map(t => t.offsets));
  return '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="43" customWidth="1"/><col min="2" max="'+(periods.length+1)+'" width="16" customWidth="1"/></cols><sheetData>'+lines.join('')+'</sheetData></worksheet>';
}

function updateReportOptions() {
  $('reportInfo').textContent = $('reportScope').value === 'all'
    ? 'Pełna historia z wpłatami i saldami wszystkich rodzin.'
    : 'Wpłaty wybranej rodziny oraz wspólne koszty i saldo funduszu za każdy miesiąc. Saldo składek liczymy od listopada 2026 r.';
  $('reportStatus').textContent = '';
}

$('exportHistory').onclick = () => {
  const families = db.families.map((name,i) => [i,name]);
  $('reportScope').innerHTML = opts([['all','Zestawienie zbiorcze'],...families],'all');
  updateReportOptions();
  const sample = new File(['xlsx'],'Czarnocin.xlsx',{type:historyMime});
  $('shareReport').hidden = !navigator.share || !navigator.canShare?.({files:[sample]});
  $('reportDialog').showModal();
};

$('reportScope').onchange = updateReportOptions;
$('downloadReport').onclick = () => exportFund(false);
$('shareReport').onclick = () => exportFund(true);

async function exportFund(share) {
  const scope = $('reportScope').value;
  const persons = scope === 'all' ? [] : [Number(scope)];
  const label = scope === 'all' ? 'zbiorczy' : db.families[scope].replace(/[^\p{L}\p{N}-]+/gu,'-');
  const name = 'Czarnocin-'+label+'-'+today()+'.xlsx';
  const status = $('reportStatus');
  status.textContent = '';
  try {
    const blob = await historyWorkbook(db,persons,fundSheet,'Czarnocin');
    if (share) {
      const file = new File([blob],name,{type:historyMime});
      await navigator.share({files:[file]});
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),60000);
    status.textContent = 'Przygotowano plik '+name;
  } catch (error) {
    if (error.name !== 'AbortError') status.textContent = share
      ? 'Udostępnianie się nie powiodło. Pobierz XLSX i dołącz plik do wiadomości.'
      : 'Błąd eksportu. '+error.message;
  }
}
