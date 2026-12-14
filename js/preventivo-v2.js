(() => {
    'use strict';
    let turnstileScript;
    function loadTurnstile() {
        if (!turnstileScript) {
            turnstileScript = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
                script.async = true;
                script.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile'));
                script.onerror = () => reject(new Error('turnstile'));
                document.head.append(script);
            });
        }
        return turnstileScript;
    }
    const forms = document.querySelectorAll('form[data-preventivo-endpoint]');
    forms.forEach(async form => {
        const endpoint = form.dataset.preventivoEndpoint;
        const sender = form.querySelector('button[type="submit"]');
        const status = form.querySelector('[data-preventivo-status]');
        const challenge = form.querySelector('[data-preventivo-turnstile]');
        let token = '', busy = false, widget, turnstile;
        let lastRequest = null;
        const ready = () => { sender.disabled = busy || !token; };
        const notice = message => { status.textContent = message; };
        const resetChallenge = () => { token = ''; ready(); turnstile.reset(widget); };

        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (busy || !token || !form.reportValidity()) return;
            const formData = new FormData(form);
            const fields = Object.fromEntries(['name', 'email', 'phone', 'zone', 'message']
                .map(key => [key, String(formData.get(key) || '').trim()]));
            if (!fields.email && !fields.phone) {
                notice('Inserisci almeno un numero di telefono o un indirizzo email.');
                form.elements.namedItem('phone').focus();
                return;
            }
            const fingerprint = JSON.stringify(fields);
            if (!lastRequest || lastRequest.fingerprint !== fingerprint) {
                lastRequest = { fingerprint, id: crypto.randomUUID() };
            }
            busy = true;
            ready();
            notice('Invio in corso…');
            try {
                const res = await fetch(endpoint + '/preventivo', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ ...fields, page: form.dataset.preventivoPage,
                        privacy: formData.get('privacy') === 'on', requestId: lastRequest.id, token }),
                    signal: AbortSignal.timeout(19000),
                });
                const data = await res.json();
                if (res.ok && data.ok === true) {
                    form.reset();
                    lastRequest = null;
                    notice('Richiesta inviata. Ti risponderemo usando il recapito che hai indicato.');
                    // Preserve the existing /stats bucket, but only count accepted live forms.
                    // Preview/test origins cannot emit this event.
                    if (['https://imbianchinipadova.it', 'https://imbianchinitrento.it'].includes(location.origin)
                        && typeof trackContact === 'function') {
                        try { trackContact('form'); } catch { /* Statistics cannot change the result. */ }
                    }
                } else if (data.code === 'challenge') {
                    notice('Verifica anti-spam scaduta. Riprova: i campi sono rimasti compilati.');
                } else if (data.code === 'fields') {
                    notice('Controlla i dati inseriti, in particolare telefono ed email.');
                } else if (data.code === 'limit') {
                    notice('Troppi tentativi ravvicinati. Aspetta un minuto oppure scrivici su WhatsApp.');
                } else {
                    notice('Non siamo riusciti a inviare la richiesta. Riprova oppure scrivici su WhatsApp.');
                }
            } catch {
                notice('Invio non confermato. Puoi riprovare senza ricompilare i campi, oppure scriverci su WhatsApp.');
            } finally {
                busy = false;
                resetChallenge();
            }
        });
        try {
            const response = await fetch(endpoint + '/config', { cache: 'no-store', signal: AbortSignal.timeout(6500) });
            const config = await response.json();
            if (!response.ok || config.ok !== true || !config.siteKey) throw new Error('not configured');
            turnstile = await loadTurnstile();
            widget = turnstile.render(challenge, {
                sitekey: config.siteKey,
                action: 'preventivo',
                appearance: 'interaction-only',
                'response-field': false,
                callback: value => { token = value; ready(); },
                'expired-callback': () => { token = ''; ready(); },
                'error-callback': () => { token = ''; ready(); notice('Verifica anti-spam non disponibile. Ricarica la pagina o scrivici su WhatsApp.'); },
            });
        } catch {
            notice('Il modulo non è disponibile in questo momento. Puoi scriverci su WhatsApp.');
        }
    });
})();
