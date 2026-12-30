'use strict';

(() => {
  const button = document.getElementById('installApp');
  const help = document.getElementById('installHelp');
  const standalone = matchMedia('(display-mode: standalone)');
  let promptEvent;
  if (button) {
    const updateButton = () => {
      button.hidden = standalone.matches || !!navigator.standalone;
    };
    updateButton();
    standalone.addEventListener('change', updateButton);
    window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      promptEvent = event;
      if (help.open) help.close();
    });
    window.addEventListener('appinstalled', () => {
      button.hidden = true;
      help.close();
    });
    button.onclick = async () => {
      if (!promptEvent) return help.showModal();
      const request = promptEvent;
      promptEvent = null;
      try {
        await request.prompt();
      } catch {
        help.showModal();
      }
    };
  }

  const note = document.createElement('div');
  note.className = 'attention';
  note.setAttribute('role','status');
  note.style.cssText = 'background:#fff2dc;color:#704219;padding:10px 5%;font-size:14px';
  document.querySelector('header').after(note);
  let failed = false;
  function showState() {
    note.hidden = navigator.onLine && !failed;
    if (!navigator.onLine) {
      note.textContent = 'Tryb offline · dane lokalne. Po powrocie internetu zsynchronizuj zmienione moduły z Dyskiem Google.';
    } else if (failed) {
      note.textContent = 'Nie udało się przygotować trybu offline. Odśwież stronę przy stabilnym połączeniu.';
    }
  }
  window.addEventListener('offline', showState);
  window.addEventListener('online', () => {
    showState();
    if (!failed) {
      note.hidden = false;
      note.textContent = 'Internet jest dostępny. Zapisz otwarty formularz, odśwież stronę i zsynchronizuj zmienione moduły.';
    }
  });
  showState();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', {scope:'./', updateViaCache:'none'}).then(registration => {
      const worker = registration.installing;
      if (worker) worker.addEventListener('statechange', () => {
        if (worker.state === 'redundant' && !registration.active) {
          failed = true;
          showState();
        }
      });
    }).catch(() => {
      failed = true;
      showState();
    });
  }
})();
