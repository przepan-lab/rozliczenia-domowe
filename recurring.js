'use strict';

const modeNames = {fixed:'Stała kwota', variable:'Zmienna kwota', optional:'Nieregularny'};

const frequencies = new Map([[1,'Co miesiąc'],[2,'Co 2 miesiące'],[3,'Co kwartał'],[6,'Co pół roku'],[12,'Co rok']]);

function scheduledNow(plan,period = month) {
  if (plan.mode === 'optional') return false;
  if (!plan.interval) return true;
  const [year,m] = period.split('-').map(Number);
  const [firstYear,firstMonth] = plan.m.split('-').map(Number);
  return ((year-firstYear)*12+m-firstMonth) % plan.interval === 0;
}

function validateSchedules(data, validMonth, count) {
  if (data.schedules === undefined) return;
  const seen = new Set();
  if (!Array.isArray(data.schedules)) throw Error('Błędna historia płatności.');
  for (const row of data.schedules) {
    const key = row.c + '/' + row.m;
    if (!Number.isInteger(row.c) || row.c < 0 || row.c >= count || !validMonth(row.m) ||
        (row.interval !== undefined && !frequencies.has(row.interval)) || seen.has(key) || !Object.hasOwn(modeNames,row.mode) ||
        (row.mode === 'fixed' && (!Number.isSafeInteger(row.amount) || row.amount <= 0 ||
          row.amount > (data.fund ? 1e11 : 1e10)))) {
      throw Error('Błędna stawka płatności cyklicznej.');
    }
    seen.add(key);
  }
}

function expenseNames() {
  return db.fund ? categories : cats;
}

function previousBills(c, period) {
  return db.bills.filter(b => b.c === c && b.m === period);
}

function latestBill(c, through) {
  const last = db.bills.filter(b => b.c === c && b.m <= through)
    .sort((a,b) => a.m.localeCompare(b.m)).at(-1);
  return last && previousBills(c,last.m).length === 1 ? last : null;
}

function schedule(c, period = month) {
  const saved = db.schedules?.filter(r => r.c === c && r.m <= period)
    .sort((a,b) => a.m.localeCompare(b.m)).at(-1);
  if (db.fund) return fundPlan(c,period,saved);
  if (saved) return saved;
  if ([5,6,9].includes(c)) {
    const last = latestBill(c,shiftMonth(period,-1));
    return {mode:'fixed',amount:last?.amount};
  }
  return {mode:(db.location === 'ursus' ? c < 2 : expected.includes(c)) ? 'variable' : 'optional'};
}

function setSchedule(data,c,m,mode,amount,funding,interval=1) {
  const row = {c,m,mode};
  if (mode !== 'optional' && interval !== 1) row.interval = interval;
  if (mode === 'fixed') row.amount = amount;
  if (data.fund && mode === 'fixed' && funding) Object.assign(row,fundingData(funding));
  data.schedules = (data.schedules || []).filter(r => r.c !== c || r.m !== m)
    .concat(row).sort((a,b) => a.m.localeCompare(b.m) || a.c-b.c);
}

function planButton(c,name) {
  if (!db.fund) return isClosed() ? '' : recurringButton('Ustaw','plan',c);
  const label = esc('Ustaw płatność · '+name);
  return '<button type="button" class="plan-edit" data-recurring="plan" data-category="'+c+
    '" aria-label="'+label+'" title="'+label+'"><span>Ustaw</span></button>';
}

function recurringSettings() {
  const rows = expenseNames().map((name,c) => {
    const plan = schedule(c);
    const history = (db.schedules || []).filter(r => r.c === c);
    const info = db.fund && fundingLabel(plan) ? '<div class="muted">'+fundingLabel(plan)+'</div>' : '';
    const label = r => {
      const rate = r.mode === 'fixed' && r.amount ? money(r.amount) : modeNames[r.mode];
      return r.mode === 'optional' ? rate : rate+' · '+frequencies.get(r.interval || 1);
    };
    if (!db.fund && [5,6,9].includes(c)) {
      const prior = latestBill(c,history.length ? shiftMonth(history[0].m,-1) : month);
      if (prior) history.unshift({m:prior.m,mode:'fixed',amount:prior.amount});
    }
    const details = history.length ? '<details><summary>Historia stawek</summary>' +
      history.map(r => '<div>'+r.m+' · '+label(r)+'</div>').join('')+'</details>' : '';
    return '<tr><td>'+name+'</td><td>'+label(plan)+info+details+'</td><td>'+
      planButton(c,name)+'</td></tr>';
  });
  return panel('Płatności cykliczne','',table(['Kategoria','Tryb lub stawka',''],rows.join('')));
}

function planEditor(c) {
  const current = schedule(c);
  const recent = latestBill(c,month);
  const amount = current.amount ?? recent?.amount;
  const modes = Object.entries(modeNames).filter(([mode]) => !db.fund || mode !== 'variable');
  modal(expenseNames()[c]+' · płatności',inp('since','Obowiązuje od','month',month,
    'min="'+(db.fund ? start : firstOpen())+'"')+
    sel('mode','Tryb',modes,current.mode)+
    sel('frequency','Częstotliwość',[...frequencies],current.interval || 1)+
    (db.fund ? fundingField(current) : '')+
    inp('rateValue','Kwota (zł)','number',amount ? amount/100 : '',
      'min="0.01" step="0.01" max="'+(db.fund ? 1e9 : 1e8)+'"')+
    '<p class="muted">Zmiana dotyczy propozycji do kolejnej zaplanowanej stawki. Wpisane rachunki zachowają swoje kwoty.</p>', () => {
      commit(data => setSchedule(data,c,$('since').value,$('mode').value,Math.round(100*$('rateValue').value),db.fund ? $('funding').value : undefined,Number($('frequency').value || 1)));
    });
  function toggle() {
    $('frequency').parentElement.hidden = $('mode').value === 'optional';
    const field = $('rateValue');
    field.disabled = $('mode').value !== 'fixed';
    field.parentElement.hidden = field.disabled;
    if (db.fund) $('funding').parentElement.hidden = field.disabled;
  }
  $('mode').onchange = toggle;
  toggle();
}

function pendingCategories() {
  if (!db.fund && isClosed()) return [];
  return expenseNames().map((_,c) => c).filter(c => {
    const plan = schedule(c);
    return scheduledNow(plan) && plan.mode === 'fixed' && plan.amount && !previousBills(c,month).length &&
      !(db.fund ? db.omitted : db.skipped)?.[month]?.includes(c);
  });
}

function recurringButton(label,task,c) {
  return '<button type="button" data-recurring="'+task+'" data-category="'+c+'">'+label+'</button>';
}

function pendingPanel() {
  const pending = pendingCategories();
  const omitted = db.fund ? (db.omitted?.[month] || []).filter(c => !previousBills(c,month).length) : [];
  if (!pending.length && !omitted.length) return '';
  const rows = pending.map(c => '<div class="check-line"><strong>'+expenseNames()[c]+
    ' · '+money(schedule(c).amount)+(db.fund && fundingLabel(schedule(c)) ? '<br>'+fundingLabel(schedule(c)) : '')+'</strong><div class="btns">'+
    recurringButton('Potwierdź','confirm',c)+recurringButton('Zmień','change',c)+
    recurringButton('Bez rachunku','omit',c)+'</div></div>');
  for (const c of omitted) {
    rows.push('<div class="check-line"><span>'+expenseNames()[c]+' · Bez rachunku</span>'+
      recurringButton('Cofnij','undo',c)+'</div>');
  }
  return '<section class="panel pending"><h2>Do potwierdzenia · '+pending.length+
    '</h2><p class="muted">Do salda i raportów trafią po potwierdzeniu.</p>'+rows.join('')+'</section>';
}

function recurringDraft(c) {
  const funding = db.fund ? fundingData(fundingValue(schedule(c))) : {};
  return {...funding,c,amount:schedule(c).amount,desc:!db.fund && c===10 ? 'INNE dom' : '',recipient:''};
}

document.addEventListener('click', event => {
  const target = event.target.closest('[data-recurring]');
  if (!target) return;
  const c = Number(target.dataset.category);
  const task = target.dataset.recurring;
  try {
    if (task === 'plan') return planEditor(c);
    if (task === 'undo' && db.fund) {
      return commit(data => {data.omitted[month] = data.omitted[month].filter(i => i !== c);});
    }
    if (!pendingCategories().includes(c)) return;
    if (task === 'omit') {
      if (!db.fund) return toggleSkipped(c);
      return commit(data => {
        data.omitted ??= {};
        (data.omitted[month] ??= []).push(c);
      });
    }
    const draft = recurringDraft(c);
    if (task === 'change') {
      if (db.fund) entry('bills','',draft);
      else bill(null,c,draft);
    }
    if (task === 'confirm') {
      if (!db.fund) delete draft.recipient;
      if (db.config && db.location!=='ursus') {
        if (effective(db.config[c],month).payer!==bankPayer) return bill(null,c,draft);
        draft.paidOn = '';
      }
      commit(data => {
        saveScheduleChoice(data,draft,null,'once');
        data.bills.push({...draft,m:month,id:crypto.randomUUID()});
      });
    }
  } catch (error) { alert(error.message); }
});

function scopeControl() {
  return sel('scope','Jak zastosować kwotę?',[
    ['','Wybierz zakres zmiany'],['once','Tylko w tym miesiącu'],['future','Od tego miesiąca na przyszłość']
  ],'once');
}

function wireScope(categoryId,amountId,row) {
  const c = Number($(categoryId).value);
  const plan = schedule(c);
  const field = $('scope');
  field.required = true;
  field.value = '';
  const base = plan.amount ?? (row?.c === c ? row.amount : null);
  function refresh() {
    const entered = Math.round(100*$(amountId).value);
    const changed = base && entered !== base && !(row?.c === c && row.amount === entered);
    field.parentElement.hidden = plan.mode !== 'fixed' || !changed;
    field.disabled = field.parentElement.hidden;
  }
  $(amountId).oninput = refresh;
  refresh();
}

function saveScheduleChoice(data,item,original,choice) {
  const plan = schedule(item.c);
  if (plan.mode !== 'fixed') return;
  if (choice === 'future') {
    setSchedule(data,item.c,month,'fixed',item.amount,db.fund ? fundingValue(item) : undefined,plan.interval);
  } else if (!plan.m) {
    const originalAmount = original?.c === item.c ? original.amount : item.amount;
    setSchedule(data,item.c,month,'fixed',plan.amount ?? originalAmount);
  }
}
