'use strict';

const expected = [0, 1, 2, 3, 4, 5, 6, 9];
const monthLabels = ['Sty','Lut','Mar','Kwi','Maj','Cze','Lip','Sie','Wrz','Paź','Lis','Gru'];
let chartScope = 'all';

function validatePeriods(data, validMonth) {
  if (data.closedThrough !== undefined && !validMonth(data.closedThrough)) {
    throw Error('Niepoprawna data zamknięcia.');
  }
  if (data.skipped === undefined) return;
  if (!data.skipped || typeof data.skipped !== 'object' || Array.isArray(data.skipped)) {
    throw Error('Niepoprawna lista pominiętych rachunków.');
  }
  for (const [period, list] of Object.entries(data.skipped)) {
    if (!validMonth(period) || !Array.isArray(list) || !list.every(c => expected.includes(c))) {
      throw Error('Niepoprawne oznaczenia rachunków.');
    }
  }
}

function lockedPart(data, end) {
  const prior = rows => rows.filter(row => row.m <= end);
  return JSON.stringify([
    prior(data.bills), prior(data.payments), prior(data.residents), data.config.map(prior),
    Object.entries(data.skipped || {}).filter(([period]) => period <= end)
  ]);
}

function checkLock(before, after) {
  const end = before.closedThrough;
  if (end && lockedPart(before, end) !== lockedPart(after, end)) {
    throw Error('Rozliczenia do ' + end + ' są zamknięte. Wybierz późniejszy miesiąc lub otwórz rozliczenie.');
  }
}

function isClosed() {
  return month <= (db.closedThrough || '');
}

function firstOpen() {
  return db.closedThrough ? shiftMonth(db.closedThrough, 1) : start;
}

function missingBills() {
  const present = new Set(monthly().map(b => b.c));
  return expected.filter(c => !present.has(c) && !db.skipped?.[month]?.includes(c));
}

function openBillMenu(arg) {
  if (isClosed()) return;
  const category = Number(arg);
  if (arg === '' || !expected.includes(category)) {
    bill(null, category);
    return;
  }
  const menu = $('billMenu');
  $('billMenuTitle').textContent = cats[category] + ' · ' + monthName();
  $('skipBill').textContent = db.skipped?.[month]?.includes(category)
    ? 'Cofnij oznaczenie „Bez rachunku”' : 'Bez rachunku';
  menu.returnValue = '';
  menu.onclose = () => {
    try {
      if (menu.returnValue === 'enter') bill(null, category);
      if (menu.returnValue === 'skip') toggleSkipped(category);
    } catch (error) {
      alert(error.message);
    }
  };
  menu.showModal();
}

function toggleSkipped(category) {
  commit(data => {
    data.skipped ??= {};
    const list = new Set(data.skipped[month]);
    if (list.has(category)) list.delete(category);
    else list.add(category);
    data.skipped[month] = [...list];
  });
}

function periodBar() {
  let label, description, control;
  if (isClosed()) {
    label = 'Miesiąc zamknięty';
    description = 'Rachunki, przelewy i zasady są zablokowane.';
    control = month === db.closedThrough ? action('Otwórz ponownie', 'reopen')
      : action('Ostatni zamknięty · ' + db.closedThrough, 'go', db.closedThrough);
  } else {
    const missing = missingBills();
    label = missing.length ? 'Brakuje rachunków · ' + missing.length : 'Rachunki sprawdzone';
    description = missing.length ? missing.map(i => cats[i]).join(' · ')
      : 'Uwzględniono wszystkie stałe pozycje.';
    if (firstOpen() !== month) {
      control = action('Najpierw zamknij ' + firstOpen(), 'go', firstOpen());
    } else {
      control = action('Zamknij miesiąc', 'close', '', 'primary');
    }
  }
  const checks = isClosed() ? '' : missingBills().map(c =>
    '<div class="check-line"><span>' + cats[c] + '</span>' +
    action('Dodaj', 'add', c) + '</div>'
  ).join('');
  const checklist = checks ? '<details class="checklist"><summary>Sprawdź brakujące pozycje</summary>' + checks + '</details>' : '';
  return '<div class="period-bar"><div><strong>' + label + '</strong><p class="muted">' +
    description + '</p>' + checklist + '</div>' + control + '</div>';
}

function closePeriod() {
  if (month !== firstOpen()) return;
  const missing = missingBills();
  if (missing.length) {
    alert('Dodaj brakujące rachunki albo oznacz „Bez rachunku” przy pozycjach bez faktury.\n\n' +
      missing.map(i => cats[i]).join(', '));
    return;
  }
  if (confirm('Zamknąć ' + monthName() + '? Rachunki, przelewy i zasady zostaną zablokowane. Salda przejdą na kolejny miesiąc.')) {
    commit(data => { data.closedThrough = month; });
  }
}

function reopenPeriod() {
  if (month !== db.closedThrough) return;
  if (confirm('Otworzyć ' + monthName() + '? Korekty mogą zmienić późniejsze salda.')) {
    commit(data => {
      if (month === start) delete data.closedThrough;
      else data.closedThrough = shiftMonth(month, -1);
    });
  }
}

function emptyBill(c) {
  const skipped = db.skipped?.[month]?.includes(c);
  const optional = !expected.includes(c);
  const status = optional ? 'Nieregularny' : skipped ? 'Bez rachunku' : 'Brak rachunku';
  return '<tr><td>' + cats[c] + '</td><td colspan="5" class="muted">' + status +
    '</td><td><div class="bill-buttons">' + action('Dodaj', 'add', c) + '</div></td></tr>';
}

function annualCosts(year) {
  const months = Array(12).fill(null);
  for (let i = 0; i < 12; i++) {
    const period = year + '-' + String(i + 1).padStart(2, '0');
    if (period >= start && period <= (db.closedThrough || '')) months[i] = 0;
  }
  for (const bill of db.bills) {
    if (Number(bill.m.slice(0, 4)) !== year) continue;
    const i = Number(bill.m.slice(5)) - 1;
    const cost = chartScope === 'all' ? bill.amount : detail(db, bill).shares[Number(chartScope)];
    months[i] = (months[i] ?? 0) + cost;
  }
  return months;
}

function comparison() {
  const year = Number(month.slice(0, 4));
  const now = annualCosts(year);
  const prior = annualCosts(year - 1);
  const peak = Math.max(1, ...now, ...prior);
  const shared = now.map((value, i) => value !== null && prior[i] !== null);
  const count = shared.filter(Boolean).length;
  const total = values => values.reduce((sum, value) => sum + (value ?? 0), 0);
  const common = values => total(values.filter((value, i) => shared[i]));
  const amount = value => value === null ? '—' : money(value);
  function change(a, b) {
    if (a === null || b === null) return '—';
    const diff = a - b;
    const percent = b ? ' (' + (100 * diff / b).toLocaleString('pl-PL', {maximumFractionDigits:1}) + '%)' : '';
    return (diff > 0 ? '+' : '') + money(diff) + percent;
  }
  function bar(value, css) {
    if (value === null) return '';
    return '<div class="cost-bar ' + css + '" style="width:' + (value / peak * 100) + '%"></div>';
  }
  const filters = sel('chartScope', 'Koszty', [['all','Cały Dom'], ...personOpts], chartScope);
  const summary = count ? 'Zmiana rok do roku dla wspólnych miesięcy (' + count + ') · ' +
    change(common(now), common(prior)) : 'Porównanie będzie dostępne po wpisaniu kosztów za te same miesiące w obu latach.';
  let rows = '';
  for (let i = 0; i < 12; i++) {
    rows += '<tr><td>' + monthLabels[i] + '</td><td class="chart-bars">' +
      bar(now[i], 'current') + bar(prior[i], 'previous') + '</td><td class="num">' +
      amount(now[i]) + '</td><td class="num">' + amount(prior[i]) +
      '</td><td class="num">' + change(now[i], prior[i]) + '</td></tr>';
  }
  const sum = values => values.some(v => v !== null) ? money(total(values)) : '—';
  rows += '<tr class="annual-total"><td colspan="2">Suma wpisanych kosztów</td><td class="num">' +
    sum(now) + '</td><td class="num">' + sum(prior) + '</td><td></td></tr>';
  const content = '<div class="chart-note"><strong>' + summary + '</strong>' +
    '<p class="muted">Uwzględniono też otwarte miesiące. Kreska oznacza brak danych. Rok zmienisz wyborem miesiąca.</p></div>' +
    table(['Miesiąc','Koszty','<span class="dot current"></span>' + year,
      '<span class="dot previous"></span>' + (year - 1),'Zmiana'], rows);
  return panel('Koszty roczne', filters, content);
}
