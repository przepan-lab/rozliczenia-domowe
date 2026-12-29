'use strict';

const key = 'rozliczenia-domowe:pozyczki:v1';
const fundKey = 'rozliczenia-domowe:czarnocin:v1';
const backupPrefix = 'Pozyczki-';
const borrowers = ['Przemek','Kazimierz','Mirek','Dom'];
// Starsze kopie nie zawierają osoby. Odczyt nie zmienia zapisanej wersji na Dysku.
const borrowerOf = loan => loan?.borrower ?? 'Przemek';
const day = () => new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Warsaw'});
const sumPaid = loan => loan.payments.reduce((sum,p) => sum + p.amount,0);
const outstanding = loan => loan.amount - sumPaid(loan);
const pretty = date => date.split('-').reverse().join('.');
let raw = localStorage.getItem(key);
let db = {location:'loans',version:1,loans:[],bank:null};
let remoteFund = null;
let saveForm;
try {
  if (raw) db = validate(JSON.parse(raw));
} catch {
  alert('Nie udało się odczytać pożyczek. Wczytaj poprawną kopię.');
}

function validate(data) {
  if (data?.location !== 'loans' || data.version !== 1 || !Array.isArray(data.loans)) {
    throw Error('Wybierz kopię modułu Pożyczki.');
  }
  const ids = new Set();
  function check(row,bank=false) {
    if (!Number.isSafeInteger(row.amount) || Math.abs(row.amount)>1e11 || (!bank && row.amount<=0)) {
      throw Error('Sprawdź kwotę.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || row.date>day() ||
        new Date(row.date).toISOString().slice(0,10)!==row.date) throw Error('Sprawdź datę wpisu.');
    if (bank) return;
    if (typeof row.id !== 'string' || !row.id || ids.has(row.id)) throw Error('Błędny identyfikator wpisu.');
    ids.add(row.id);
  }
  if (data.bank) check(data.bank,true);
  for (const loan of data.loans) {
    check(loan);
    const name = borrowerOf(loan);
    if (typeof name !== 'string' || !name.trim() || name.length > 100) {
      throw Error('Sprawdź dane osoby pożyczającej.');
    }
    if (typeof loan.desc !== 'string' || !loan.desc.trim() || !Array.isArray(loan.payments)) {
      throw Error('Uzupełnij opis pożyczki.');
    }
    for (const payment of loan.payments) {
      check(payment);
      if (payment.date < loan.date) throw Error('Data zwrotu poprzedza pożyczkę.');
    }
    if (outstanding(loan)<0) throw Error('Suma zwrotów przekracza kwotę pożyczki.');
  }
  return data;
}

function save(data) {
  if (localStorage.getItem(key)!==raw) throw Error('Pożyczki zmieniły się w innej karcie. Odśwież stronę.');
  const json = JSON.stringify(validate(data));
  localStorage.setItem(key,json);
  raw = json;
  db = data;
  render();
  window.dispatchEvent(new Event('settlementchange'));
}

function commit(change) {
  const next = raw ? validate(JSON.parse(raw)) : structuredClone(db);
  change(next);
  save(next);
}

function updateFund(snapshot) {
  remoteFund = snapshot;
  render();
}

// Never persist fund data in the loan ledger or update the Czarnocin storage key.
function readBalance() {
  const local = localStorage.getItem(fundKey);
  let data = JSON.parse(local);
  let note = 'Czarnocin · dane z tego urządzenia';
  if (remoteFund?.data) {
    const base = JSON.parse(localStorage.getItem(fundKey+':drive-base'));
    const matches = local === JSON.stringify(remoteFund.data);
    if (!local || matches || (base?.json === local && remoteFund.parents.has(base.id))) {
      data = remoteFund.data;
      note = 'Czarnocin · odczyt z Dysku Google';
    } else if (base?.id !== remoteFund.id) {
      return {note:'Kopie Czarnocina różnią się. Zsynchronizuj Czarnocin i odśwież Pożyczki.'};
    } else {
      note += ' · zmiany lokalne';
    }
  } else if (remoteFund?.error) {
    note += ' · '+remoteFund.error;
  } else if (remoteFund) {
    note += ' · brak kopii funduszu na tym Dysku';
  }
  if (!data) return {note:remoteFund?.error || 'Brak danych funduszu. Połącz Dysk Google lub wczytaj dane w Czarnocinie.'};
  const period = day().slice(0,7);
  const balance = fundTotals(data,period).closing;
  if (data.fund !== 'czarnocin' || !Number.isSafeInteger(balance)) throw Error();
  return {balance,note:note+' · '+period};
}

function button(label,task,id='',payment='',style='') {
  return '<button type="button" class="'+style+'" data-task="'+task+'" data-id="'+esc(id)+
    '" data-payment="'+esc(payment)+'">'+label+'</button>';
}

function loanRow(loan) {
  const left = outstanding(loan);
  const history = [...loan.payments].sort((a,b) => b.date.localeCompare(a.date)).map(p =>
    '<div class="line"><span>'+pretty(p.date)+' · '+money(p.amount)+'</span>'+
    button('Edytuj','repay',loan.id,p.id)+'</div>').join('');
  return '<article class="loan"><div class="loan-row"><div><h3>'+esc(borrowerOf(loan))+' · '+esc(loan.desc)+'</h3>'+
    '<p class="muted">'+pretty(loan.date)+' · Pożyczono '+money(loan.amount)+' · Zwrócono '+money(sumPaid(loan))+
    '</p></div><strong>'+(left ? 'Pozostało '+money(left) : 'Spłacono')+'</strong>'+
    '<div class="btns">'+(left ? button('Zwróć','repay',loan.id,'','primary') : '')+
    button('Edytuj','edit',loan.id)+'</div></div>'+
    (history ? '<details><summary>Historia spłat ('+loan.payments.length+')</summary>'+history+'</details>' : '')+'</article>';
}

function render() {
  const archiveOpen = $('archive')?.open;
  let fund;
  try { fund = readBalance(); }
  catch { fund = {note:'Nie udało się odczytać salda. Sprawdź dane Czarnocina.'}; }
  const loans = [...db.loans].sort((a,b) => b.date.localeCompare(a.date));
  const active = loans.filter(outstanding);
  const closed = loans.filter(l => !outstanding(l));
  const debt = active.reduce((total,l) => total + outstanding(l),0);
  const available = fund.balance === undefined ? undefined : fund.balance - debt;
  const card = (name,value) => '<div class="card"><h3>'+name+'</h3><div class="amount">'+
    (value === undefined ? '—' : money(value))+'</div></div>';
  const bank = db.bank;
  const difference = bank && available !== undefined ? bank.amount-available : null;
  const bankNote = bank ? money(bank.amount)+' · '+pretty(bank.date)+
    (difference === null ? '' : ' · Różnica względem dostępnych środków '+money(difference)) : 'Porównaj z dostępnymi środkami';
  $('view').innerHTML = '<div class="cards">'+card('Saldo funduszu Czarnocin',fund.balance)+
    card('Dostępne środki',available)+card('Do zwrotu',debt)+'</div>'+
    '<p class="source muted">'+esc(fund.note)+'</p>'+
    panel('Aktywne pożyczki · '+active.length,'',active.map(loanRow).join('') || '<p class="empty">Brak pożyczek do spłaty.</p>')+
    '<div class="panel bank loan-row"><div><h3>Saldo konta bankowego</h3><p class="muted">'+bankNote+'</p></div>'+
    button(bank ? 'Zmień saldo' : 'Wpisz saldo','bank')+'</div>'+
    '<details id="archive" class="panel archive" '+(archiveOpen ? 'open' : '')+'><summary>Spłacone pożyczki · '+
    closed.length+'</summary>'+(closed.map(loanRow).join('') || '<p class="empty">Brak spłaconych pożyczek.</p>')+'</details>';
}

function fields(row,amount,minDate,bank=false) {
  return inp('date','Data','date',row?.date || day(),'min="'+minDate+'" max="'+day()+'"')+
    inp('amount','Kwota (zł)','number',amount === undefined ? '' : (amount/100).toFixed(2),
      'step="0.01" min="'+(bank ? -1e9 : 0.01)+'" max="1000000000"');
}

function values() {
  return {date:$('date').value,amount:Math.round(Number($('amount').value)*100)};
}

function editLoan(loan) {
  const names = new Set([...borrowers,...db.loans.map(borrowerOf)]);
  const options = Array.from(names,name => [name,name]);
  options.push(['','+ Dodaj inną osobę']);
  modal(loan ? 'Edytuj pożyczkę' : 'Nowa pożyczka',
    sel('borrower','Pożyczający',options,borrowerOf(loan))+
    '<p class="muted">Wybierz Dom, aby pożyczka i jej zwroty trafiły automatycznie na subkonto Domu.</p>'+
    inp('newBorrower','Imię lub nazwa osoby','text','','maxlength="100"')+
    fields(loan,loan?.amount,'1900-01-01')+
    inp('description','Opis','text',loan?.desc || '','maxlength="300"')+
    (loan && !loan.payments.length ? button('Usuń pożyczkę','remove',loan.id,'','danger') : ''), () => {
    const entered = $('borrower').value || $('newBorrower').value.trim().replace(/\s+/g,' ');
    if (!entered) throw Error('Wpisz osobę pożyczającą.');
    const borrower = [...names].find(name => name.localeCompare(entered,'pl',{sensitivity:'accent'}) === 0) || entered;
    const item = {...values(),borrower,desc:$('description').value.trim()};
    commit(data => {
      if (loan) Object.assign(data.loans.find(l => l.id===loan.id),item);
      else data.loans.unshift({...item,id:crypto.randomUUID(),payments:[]});
    });
  });
  const custom = $('newBorrower');
  function showCustomField() {
    custom.disabled = $('borrower').value !== '';
    custom.parentElement.hidden = custom.disabled;
  }
  $('borrower').onchange = showCustomField;
  showCustomField();
}

function repay(loan,id) {
  const payment = loan.payments.find(p => p.id===id);
  modal(payment ? 'Edytuj zwrot' : 'Zwrot pożyczki','<p>'+esc(borrowerOf(loan))+' · '+esc(loan.desc)+'</p>'+
    fields(payment,payment?.amount ?? outstanding(loan),loan.date)+
    (payment ? button('Usuń zwrot','remove',loan.id,id,'danger') : '<p class="muted">Przy częściowym zwrocie wpisz mniejszą kwotę.</p>'), () => {
    commit(data => {
      const row = data.loans.find(l => l.id===loan.id);
      if (payment) Object.assign(row.payments.find(p => p.id===id),values());
      else row.payments.push({...values(),id:crypto.randomUUID()});
    });
  },'Zapisz zwrot');
}

function editBank() {
  modal('Saldo konta bankowego',fields(db.bank,db.bank?.amount,'1900-01-01',true)+
    (db.bank ? button('Usuń saldo','remove','','','danger') : ''), () => {
    commit(data => {data.bank = values();});
  });
}

$('newLoan').onclick = () => editLoan();
document.addEventListener('click',event => {
  const target = event.target.closest('[data-task]');
  if (!target) return;
  const {task,id,payment} = target.dataset;
  const loan = db.loans.find(l => l.id===id);
  try {
    if (task==='edit') editLoan(loan);
    if (task==='repay') repay(loan,payment);
    if (task==='bank') editBank();
    if (task==='remove' && confirm('Usunąć ten wpis?')) {
      commit(data => {
        if (!id) data.bank = null;
        else if (payment) {
          const row = data.loans.find(l => l.id===id);
          row.payments = row.payments.filter(p => p.id!==payment);
        } else data.loans = data.loans.filter(l => l.id!==id || l.payments.length);
      });
      $('dialog').close();
    }
  } catch (error) { alert(error.message); }
});

$('file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';
  try {
    const next = validate(JSON.parse(await file.text()));
    if (confirm('Zastąpić pożyczki i historię spłat wybraną kopią?')) save(next);
  } catch (error) { alert(error.message); }
};
window.addEventListener('storage',event => {
  if (!event.key || event.key===fundKey || event.key===fundKey+':drive-base') updateFund(null);
});
window.addEventListener('pageshow',render);
document.addEventListener('visibilitychange',() => {if (!document.hidden) render();});
render();
