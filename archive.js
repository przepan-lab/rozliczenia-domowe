'use strict';

function setupArchive({dashboard, fileName, listFiles, upload, drive, currentVersions, connected, ready}) {
  const bundleName = 'rozliczenia-archiwum.json';
  const format = 'rozliczenia-domowe-all-v1';
  const moduleId = dashboard ? null : key.split(':')[1];
  const button = document.createElement('button');
  const dialog = document.createElement('dialog');
  const info = document.createElement('p');
  const title = dashboard ? 'Kopie zbiorcze' : 'Historia kopii';
  button.textContent = title;
  dialog.setAttribute('aria-labelledby','archiveTitle');
  dialog.innerHTML = '<h2 id="archiveTitle">'+title+'</h2>'+
    '<p class="muted"></p><label>Data i godzina zapisu (Warszawa)<select id="archiveVersion"></select></label>'+
    '<p role="status"></p><div class="actions"><button type="button" class="primary">Przywróć</button>'+
    '<a class="primary" style="padding:8px 12px;border-radius:7px;text-decoration:none" hidden>Pobierz JSON</a><button type="button">Zamknij</button></div>';
  document.body.append(dialog);
  const versions = $('archiveVersion');
  const result = dialog.querySelector('[role=status]');
  const download = dialog.querySelector('a');
  const restore = dialog.querySelector('button');
  const help = dialog.querySelector('p');
  dialog.querySelector('button:last-child').onclick = () => dialog.close();
  restore.hidden = true;
  let generation = 0;
  let files = [];
  let selected;

  function message(text) {
    info.textContent = text;
  }

  if (dashboard) {
    const section = document.createElement('section');
    section.className = 'panel';
    section.innerHTML = '<div class="panelhead" style="flex-wrap:wrap"><h2>Kopie bezpieczeństwa</h2></div>';
    section.firstChild.append(button);
    info.style.padding = '12px 16px';
    info.setAttribute('role','status');
    section.append(info);
    $('view').after(section);
    help.textContent = 'Plik zawiera wszystkie cztery moduły. Aby odzyskać dane, wybierz ten plik w „Wczytaj kopię” lub „Importuj JSON” w odpowiednim module. Każdy moduł przywracasz osobno.';
  } else {
    $('disconnectDrive').after(button);
    help.textContent = 'Każdy zapis na Dysku tworzy osobną wersję tego modułu. Przywrócenie wymaga potwierdzenia i zachowuje wcześniejsze wersje.';
    $('file').onchange = async event => {
      const file = event.target.files[0];
      if (!file) return;
      event.target.value = '';
      const original = raw;
      try {
        const data = JSON.parse(await file.text());
        if (original !== raw) throw Error('Dane się zmieniły. Ponów import.');
        importBackup(data?.format === format ? data.modules?.[moduleId] : data);
      } catch (error) {
        alert('Nie udało się wczytać kopii. '+error.message);
      }
    };
  }

  const stamp = date => new Date(date).toLocaleString('pl-PL',{timeZone:'Europe/Warsaw'});
  async function saveBundle(snapshots) {
    const ids = Object.keys(dashboardModules);
    const missing = ids.filter(id => !snapshots[id]?.id || !snapshots[id].data);
    if (missing.length) {
      message('Do kopii zbiorczej brakuje danych na Dysku. Zsynchronizuj moduły: '+
        missing.map(id => dashboardModules[id].name).join(', ')+'.');
      return;
    }
    const sources = Object.fromEntries(ids.map(id => [id, snapshots[id].id]));
    const modules = Object.fromEntries(ids.map(id => [id, snapshots[id].data]));
    try {
      const latest = (await listFiles(bundleName))[0];
      let date = latest?.createdTime;
      if (!latest || ids.some(id => latest.appProperties?.[id] !== sources[id])) {
        const saved = await upload({format,modules},[],bundleName,sources);
        date = saved.createdTime || Date.now();
      }
      message('Kopia 4 modułów na Dysku Google · '+stamp(date)+'. Obejmuje zsynchronizowane dane.');
    } catch (error) {
      message('Nie udało się sprawdzić lub zapisać kopii zbiorczej. '+error.message);
    }
  }

  function clearSelection() {
    generation++;
    if (download.href) URL.revokeObjectURL(download.href);
    download.removeAttribute('href');
    download.hidden = true;
    restore.hidden = true;
    selected = null;
  }

  function reset() {
    clearSelection();
    files = [];
    versions.replaceChildren();
    result.textContent = '';
    if (dialog.open) dialog.close();
    message('Połącz z Dyskiem Google. Pulpit automatycznie zapisze kopię po zmianie danych na Dysku.');
  }

  async function selectVersion() {
    clearSelection();
    const request = generation;
    const file = files[versions.selectedIndex];
    if (!file) return;
    result.textContent = 'Wczytuję kopię…';
    try {
      const data = await drive('drive/v3/files/'+encodeURIComponent(file.id)+'?alt=media');
      if (request !== generation) return;
      if (dashboard) {
        if (data?.format !== format || Object.keys(dashboardModules).some(id => !data.modules?.[id])) {
          throw Error('Niekompletna kopia zbiorcza.');
        }
        result.textContent = 'Dom · Czarnocin · Ursus · Pożyczki';
      } else {
        selected = validate(data);
        result.textContent = selected.loans ? 'Pożyczki: '+selected.loans.length :
          'Rachunki: '+selected.bills.length+' · Wpłaty i zwroty: '+selected.payments.length;
        restore.hidden = false;
      }
      download.href = URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
      download.download = (dashboard ? 'Rozliczenia-wszystkie-' : backupPrefix)+file.createdTime.replace(/:/g,'-')+'.json';
      download.hidden = false;
    } catch (error) {
      if (request === generation) result.textContent = error.message;
    }
  }

  restore.onclick = async () => {
    const request = generation;
    restore.disabled = true;
    versions.disabled = true;
    try {
      const {heads} = await currentVersions();
      if (request !== generation) return;
      const base = JSON.parse(localStorage.getItem(key+':drive-base') || 'null');
      if (!ready() || heads.length !== 1 || heads[0].id !== base?.id ||
          raw !== base.json || localStorage.getItem(key) !== raw) {
        throw Error('Najpierw zamknij okno i zsynchronizuj bieżące dane modułu.');
      }
      const original = raw;
      importBackup(selected);
      if (original !== raw) dialog.close();
      else result.textContent = 'Dane pozostają bez zmian.';
    } catch (error) {
      if (request === generation) result.textContent = error.message;
    } finally {
      restore.disabled = false;
      versions.disabled = false;
    }
  };
  versions.onchange = selectVersion;
  dialog.onclose = clearSelection;
  button.onclick = async () => {
    if (!connected()) return alert('Najpierw połącz aplikację z Dyskiem Google.');
    clearSelection();
    const request = generation;
    versions.replaceChildren();
    result.textContent = 'Sprawdzam dostępne wersje…';
    dialog.showModal();
    try {
      const list = await listFiles(dashboard ? bundleName : fileName);
      if (request !== generation) return;
      files = list;
      if (!files.length) {
        result.textContent = 'Brak zapisanych kopii na Dysku.';
        return;
      }
      files.forEach((file,i) => versions.add(new Option(stamp(file.createdTime)+' · #'+(files.length-i),file.id)));
      await selectVersion();
    } catch (error) {
      if (request === generation) result.textContent = error.message;
    }
  };
  reset();
  return {button,dialog,reset,saveBundle,message};
}
