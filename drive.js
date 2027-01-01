'use strict';

(() => {
  const clientId = '718099948787-5e7gcpf6tp7d053500lntj6gnfsfcgd8.apps.googleusercontent.com';
  const scope = 'https://www.googleapis.com/auth/drive.appdata';
  const projectNumber = clientId.split('-')[0];
  const dashboard = document.body.dataset.location === 'dashboard';
  const isHome = document.body.dataset.location === 'dom';
  const isFund = document.body.dataset.fund === 'czarnocin';
  const isLoans = document.body.dataset.location === 'loans';
  const fileName = isLoans ? 'pozyczki.json' : document.body.dataset.location === 'ursus' ? 'ursus.json'
    : isFund ? 'czarnocin.json' : 'rozliczenia-domowe.json';
  const baseKey = key + ':drive-base';
  const button = $('connectDrive');
  const dialog = $('versions');
  const sessionKey = 'rozliczenia-domowe:drive-session:' + clientId;
  let token = '';
  let expiresAt = 0;
  let expiry, timer;
  let busy = false;
  let pending = false;
  let paused = false;

  function status(message, warning = false) {
    $('driveState').textContent = message;
    $('driveState').classList.toggle('warn', warning);
    $('driveState').style.overflowWrap = 'anywhere';
  }

  async function driveError(response, path) {
    const operation = path.startsWith('upload/') ? 'zapis kopii'
      : path.includes('alt=media') ? 'odczyt kopii' : 'lista kopii';
    const body = await response.json().catch(() => null);
    const error = body?.error;
    const reason = error?.details?.find(item => item?.reason)?.reason
      || error?.errors?.[0]?.reason || error?.status;
    const code = typeof reason === 'string' && /^[a-zA-Z0-9_]{1,80}$/.test(reason)
      ? reason : 'brak kodu przyczyny';
    const prefix = 'Dysk Google · ' + operation + ' · ' + response.status + ' (' + code + '). ';
    switch (code) {
      case 'SERVICE_DISABLED':
      case 'accessNotConfigured':
        return Error(prefix + 'Sprawdź, czy Google Drive API jest włączone w projekcie ' + projectNumber + '. Po włączeniu odczekaj kilka minut i kliknij „Synchronizuj”.');
      case 'ACCESS_TOKEN_SCOPE_INSUFFICIENT':
      case 'insufficientPermissions':
        disconnect('Brak uprawnień.');
        return Error(prefix + 'Połącz ponownie i zezwól na dostęp do folderu aplikacji.');
      case 'storageQuotaExceeded':
        return Error(prefix + 'Brak miejsca na Dysku Google.');
      case 'rateLimitExceeded':
      case 'userRateLimitExceeded':
      case 'RATE_LIMIT_EXCEEDED':
        return Error(prefix + 'Przekroczono limit zapytań. Spróbuj ponownie za kilka minut.');
      case 'domainPolicy':
        return Error(prefix + 'Administrator konta ograniczył dostęp aplikacji do Dysku.');
      default:
        return Error(prefix + 'Zachowaj kopię lokalną i podaj ten komunikat przy zgłoszeniu problemu.');
    }
  }

  // All four pages share the current tab. Never put credentials in the
  // settlement data, backups, URLs or persistent local storage.
  function connect(accessToken, deadline) {
    token = accessToken;
    expiresAt = deadline;
    clearTimeout(expiry);
    expiry = setTimeout(() => disconnect('Sesja wygasła. Połącz ponownie.'), deadline - Date.now());
    paused = false;
    button.textContent = 'Synchronizuj';
    $('disconnectDrive').hidden = false;
    sync();
  }

  function restoreConnection() {
    try {
      const session = JSON.parse(sessionStorage.getItem(sessionKey));
      if (!session) return;
      if (typeof session.token !== 'string' || !session.token ||
          !Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now()) {
        disconnect('Sesja wygasła. Połącz ponownie.');
        return;
      }
      connect(session.token, session.expiresAt);
    } catch {
      // Manual login still works if the browser blocks session storage.
    }
  }

  function disconnect(message) {
    try { sessionStorage.removeItem(sessionKey); } catch {}
    expiresAt = 0;
    token = '';
    if (isLoans) updateFund(null);
    if (isHome) updateLoans(null);
    if (dashboard) {
      $('dispatch')?.close();
      updateDashboard({});
    }
    clearTimeout(timer);
    clearTimeout(expiry);
    button.disabled = busy;
    button.textContent = 'Połącz z Dyskiem Google';
    $('disconnectDrive').hidden = true;
    if (dialog?.open) dialog.close();
    archive.reset();
    archive.button.disabled = busy;
    status(message, true);
  }

  async function drive(path, options = {}) {
    if (!token) throw Error('Połącz ponownie z Dyskiem Google.');
    if (Date.now() >= expiresAt) {
      disconnect('Sesja wygasła. Połącz ponownie.');
      throw Error('Sesja wygasła. Połącz ponownie.');
    }
    const response = await fetch('https://www.googleapis.com/' + path, {
      ...options,
      headers: {...options.headers, Authorization: 'Bearer ' + token},
      cache: 'no-store',
      signal: AbortSignal.timeout(30000)
    });
    if (!token) throw Error('Sesja zakończona.');
    if (response.status === 401) {
      disconnect('Sesja wygasła.');
      throw Error('Sesja wygasła. Połącz ponownie.');
    }
    if (!response.ok) throw await driveError(response, path);
    return response.json();
  }

  // Each save creates a snapshot. Concurrent saves sharing a parent both survive.
  async function listFiles(name) {
    const params = new URLSearchParams({
      spaces: 'appDataFolder',
      q: "name = '" + name + "' and trashed = false",
      fields: 'nextPageToken,incompleteSearch,files(id,createdTime,appProperties)',
      pageSize: '100'
    });
    const files = [];
    let page;
    do {
      page = await drive('drive/v3/files?' + params);
      if (page.incompleteSearch) throw Error('Niepełna lista plików. Powtórz synchronizację.');
      files.push(...page.files);
      if (page.nextPageToken) params.set('pageToken', page.nextPageToken);
    } while (page.nextPageToken);
    return files.sort((a,b) => Date.parse(b.createdTime) - Date.parse(a.createdTime));
  }

  async function currentVersions(name = fileName) {
    const files = await listFiles(name);
    const parents = new Set(files.flatMap(file => Object.values(file.appProperties || {})));
    const heads = files.filter(file => !parents.has(file.id));
    if (files.length && !heads.length) throw Error('Nie udało się ustalić wersji bieżącej.');
    return {heads, parents};
  }

  async function upload(data, parents, name = fileName, properties = {}) {
    const meta = {
      name,
      parents: ['appDataFolder'],
      mimeType: 'application/json',
      appProperties: {...properties, ...Object.fromEntries(parents.map((file, i) => ['parent' + i, file.id]))}
    };
    const boundary = crypto.randomUUID();
    const part = value => '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(value) + '\r\n';
    return drive('upload/drive/v3/files?uploadType=multipart&fields=id,createdTime', {
      method: 'POST',
      headers: {'Content-Type': 'multipart/related; boundary=' + boundary},
      body: part(meta) + part(data) + '--' + boundary + '--\r\n'
    });
  }

  function summary(data) {
    if (isLoans) return data.loans.length + ' pożyczek';
    if (isFund) return fundSummary(data);
    return data.bills.length + ' rachunków, ' + data.payments.length + ' przelewów';
  }

  function choose(options) {
    return new Promise(resolve => {
      const urls = [];
      const list = $('choices');
      list.replaceChildren();
      dialog.returnValue = '';
      options.forEach(({label, data}, index) => {
        const row = document.createElement('div');
        row.className = 'version-row';
        const title = document.createElement('strong');
        title.textContent = label + ' · ' + summary(data);
        const download = document.createElement('a');
        download.href = URL.createObjectURL(new Blob([JSON.stringify(data)], {type:'application/json'}));
        urls.push(download.href);
        download.download = backupPrefix + 'kopia-' + today() + '-' + index + '.json';
        download.textContent = 'Pobierz kopię';
        const use = document.createElement('button');
        use.textContent = 'Wybierz';
        use.onclick = () => {
          if (confirm('Użyć wersji „' + label + '” na tym urządzeniu i na Dysku?')) dialog.close(String(index));
        };
        row.append(title, use, download);
        list.append(row);
      });
      dialog.onclose = () => {
        urls.forEach(url => URL.revokeObjectURL(url));
        resolve(dialog.returnValue ? options[Number(dialog.returnValue)] : null);
      };
      dialog.showModal();
    });
  }

  async function reconcile() {
    const original = raw;
    const base = JSON.parse(localStorage.getItem(baseKey) || 'null');
    function checkLocal() {
      if (!token || raw !== original || localStorage.getItem(key) !== original || document.querySelector('dialog[open]')) {
        throw Error('Sprawdź dane i ponów synchronizację po zamknięciu formularzy.');
      }
    }
    const {heads: files, parents} = await currentVersions();
    checkLocal();
    const sameBase = files.length === 1 && base?.id === files[0].id;
    const unchanged = base && original === base.json;
    if (original && JSON.stringify(validate(JSON.parse(original))) !== JSON.stringify(db)) {
      throw Error('Sprawdź dane lokalne przed synchronizacją.');
    }
    let data = db;
    let save = false;
    if (!files.length) {
      if (!original && isLoans) return true;
      if (!original) throw Error('Dysk i przeglądarka są puste. Najpierw wczytaj kopię lub dodaj dane.');
      if (!confirm('Utworzyć prywatną kopię na wybranym Dysku Google? ' + summary(db))) return false;
      save = true;
    } else if (sameBase) {
      save = !unchanged;
    } else {
      const versions = [];
      for (const file of files) {
        const remote = validate(await drive('drive/v3/files/' + encodeURIComponent(file.id) + '?alt=media'));
        versions.push({data:remote, label:'Dysk · ' + new Date(file.createdTime).toLocaleString('pl-PL')});
      }
      checkLocal();
      const remote = versions[0].data;
      if (files.length === 1 && JSON.stringify(remote) === original) {
        data = db;
      } else if (files.length === 1 && (!original || (unchanged && parents.has(base.id)))) {
        if (!original && !confirm('Wczytać rozliczenia z Dysku Google? ' + summary(remote))) return false;
        data = remote;
      } else {
        if (original) versions.unshift({data:db, label:'Ta przeglądarka'});
        const selected = await choose(versions);
        if (!selected) return false;
        data = selected.data;
        save = files.length > 1 || data !== remote;
      }
    }
    checkLocal();
    const result = save ? await upload(data, files) : files[0];
    checkLocal();
    const json = JSON.stringify(data);
    if (json !== raw) {
      localStorage.setItem(key, json);
      raw = json;
      db = data;
      refreshOpeningMonth();
    }
    localStorage.setItem(baseKey, JSON.stringify({id:result.id, json}));
    return true;
  }

  async function readRelated(name,update,conflict) {
    try {
      const {heads,parents} = await currentVersions(name);
      if (heads.length > 1) throw Error(conflict);
      const head = heads[0];
      const data = head ? await drive('drive/v3/files/' + encodeURIComponent(head.id) + '?alt=media') : null;
      if (token) update({data,id:head?.id,parents});
    } catch (error) {
      if (token) update({error:error.message});
    }
  }

  const archive = setupArchive({
    dashboard, fileName, listFiles, upload, drive, currentVersions,
    connected: () => !!token,
    ready: () => !busy && !pending && !paused && !!token
  });

  // The dashboard never writes to the individual settlement files.
  if (dashboard && typeof setupReports === 'function') {
    setupReports({clientId, currentVersions, upload, read: id =>
      drive('drive/v3/files/' + encodeURIComponent(id) + '?alt=media')});
  }

  async function readDashboard() {
    const snapshots = {};
    const results = await Promise.allSettled(Object.entries(dashboardModules).map(async ([id, module]) => {
      await readRelated(module.file, snapshot => { snapshots[id] = snapshot; }, 'Kilka wersji na Dysku.');
    }));
    if (!token) throw Error('Połącz ponownie z Dyskiem Google.');
    if (results.some(result => result.status === 'rejected')) throw Error('Sprawdź połączenie z Dyskiem.');
    updateDashboard(snapshots);
    const complete = Object.values(snapshots).every(snapshot => !snapshot.error);
    if (complete) await archive.saveBundle(snapshots);
    else archive.message('Kopia zbiorcza czeka na rozwiązanie problemu z synchronizacją.');
    return complete;
  }

  async function sync() {
    if (!token || busy || archive.dialog.open) return;
    clearTimeout(timer);
    busy = true;
    archive.button.disabled = true;
    pending = false;
    button.disabled = true;
    $('disconnectDrive').disabled = true;
    status('Sprawdzam dane na Dysku Google…');
    try {
      if (isLoans) await readRelated('czarnocin.json',updateFund,'Kilka wersji funduszu. Zsynchronizuj Czarnocin.');
      if (isHome) await readRelated('pozyczki.json',updateLoans,'Kilka wersji pożyczek. Zsynchronizuj Pożyczki.');
      paused = !(await (dashboard ? readDashboard() : reconcile()));
      if (paused) status(dashboard ? 'Niepełny odczyt. Sprawdź komunikaty na pulpicie.' : 'Synchronizacja wstrzymana. Zmiany pozostają lokalne.', true);
      else status((dashboard ? 'Sprawdzono Dysk · ' : 'Zsynchronizowano · ') + new Date().toLocaleTimeString('pl-PL'));
    } catch (error) {
      paused = true;
      status('Brak synchronizacji. ' + error.message, true);
    } finally {
      busy = false;
      archive.button.disabled = false;
      button.disabled = false;
      $('disconnectDrive').disabled = false;
      if (pending && token && localStorage.getItem(key) === raw) schedule();
    }
  }

  function schedule() {
    archive.button.disabled = true;
    clearTimeout(timer);
    status('Zapisano lokalnie. Oczekiwanie na synchronizację…');
    timer = setTimeout(sync, 900);
  }

  window.addEventListener('settlementchange', () => {
    if (paused) return;
    if (!token) return status('Zapisano lokalnie. Synchronizacja nieaktywna.', true);
    if (busy) pending = true;
    else schedule();
  });
  window.addEventListener('storage', event => {
    if (event.key === key && event.newValue !== raw) {
      paused = true;
      clearTimeout(timer);
      archive.button.disabled = busy;
      status('Dane zmieniono w innej karcie. Odśwież stronę.', true);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && token && !paused && !document.querySelector('dialog[open]')) sync();
  });
  $('disconnectDrive').onclick = () => disconnect('Rozłączono. Zapis lokalny.');
  button.onclick = () => {
    if (token) return sync();
    if (!window.google?.accounts?.oauth2) return status('Nie wczytano logowania Google. Sprawdź połączenie i odśwież stronę.', true);
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      include_granted_scopes: false,
      error_callback: () => disconnect('Okno logowania zamknięte lub zablokowane.'),
      callback: result => {
        if (!result.access_token || !result.scope?.split(' ').includes(scope)) {
          return disconnect('Brak zgody na dostęp do folderu aplikacji.');
        }
        const lifetime = Number(result.expires_in);
        if (!Number.isFinite(lifetime) || lifetime <= 0) return disconnect('Nieprawidłowy czas sesji Google.');
        const deadline = Date.now() + lifetime * 1000;
        try {
          sessionStorage.setItem(sessionKey, JSON.stringify({token:result.access_token, expiresAt:deadline}));
        } catch {
          // Keep the connection in this page when tab storage is unavailable.
        }
        connect(result.access_token, deadline);
      }
    });
    button.disabled = true;
    status('Logowanie do Google…');
    client.requestAccessToken({prompt:'select_account'});
  };
  // A page restored from browser history may have a stale account or local copy.
  window.addEventListener('pagehide', () => {
    clearTimeout(expiry);
    clearTimeout(timer);
    token = '';
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) window.location.reload();
  });
  restoreConnection();
})();
