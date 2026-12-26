(function () {
  var $ = function (id) { return document.getElementById(id); };
  var TYPES = { call: 'Call waiter', bill: 'Bill', menu: 'Menu' };
  var TITLE = 'Tableside staff';

  var active = false;        // signed in and showing the dashboard
  var tickets = new Map();   // id -> ticket not yet done
  var chats = new Map();     // tableId -> { label, messages: Map id -> message }
  var known = new Set();     // ticket and message ids already alerted or loaded
  var loaded = false;        // the first load must not beep for old requests
  var version = 0;           // goes up on every live change, to spot out-of-date answers
  var clockSkew = 0;         // server time minus this device's time
  var selected = null;       // table whose chat is open
  var socket, retryMs = 1000, retryTimer, syncing = false, serverOk = false;
  var audio, wakeLock;
  var worker, pushKey, subscription;
  var guardShown = '';       // what the spam controls show now

  function request(path, method, body) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 10000);
    var options = { method: method || 'GET', cache: 'no-store', signal: controller.signal };
    if (body) {
      options.headers = { 'content-type': 'application/json' };
      options.body = JSON.stringify(body);
    }
    return fetch('/api/staff' + path, options).then(function (response) {
      if (response.status === 401 && path !== '/login') showLogin();
      if (!response.ok) throw response.status;
      return response.json();
    }).finally(function () { clearTimeout(timer); });
  }

  // ---- sign in and out ----

  function showLogin() {
    active = false;
    clearTimeout(retryTimer);
    if (socket) socket.close();
    tickets.clear(); chats.clear(); known.clear();
    renderGuard({ muted: [], phones: [], blocked: [] });
    loaded = false;
    selected = null;
    document.title = TITLE;
    $('dashboard').hidden = true;
    $('login').hidden = false;
  }

  function start() {
    request('/me').then(function (me) {
      active = true;
      $('restaurant').textContent = me.restaurant;
      $('admin').hidden = me.role !== 'admin';
      $('login').hidden = true;
      $('dashboard').hidden = false;
      render();
      connect();
      sync();
      keepAwake();
      setUpPush();
    }).catch(function (error) {
      if (error === 401) return; // the sign-in form is now showing
      $('login').hidden = false;
      $('loginError').textContent = 'Cannot reach the server. Reload to try again.';
    });
  }

  // ---- alerts ----

  function beep() {
    if (!audio || audio.state !== 'running') return;
    [0, 0.22].forEach(function (delay) {
      var tone = audio.createOscillator();
      var volume = audio.createGain();
      var at = audio.currentTime + delay;
      tone.frequency.value = 880;
      volume.gain.setValueAtTime(0.5, at);
      volume.gain.exponentialRampToValueAtTime(0.001, at + 0.18);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 0.2);
    });
  }

  function alertStaff() {
    var flash = $('flash');
    flash.classList.remove('on');
    void flash.offsetWidth; // restarts the animation
    flash.classList.add('on');
    beep();
  }

  // Browsers only allow sound after a tap.
  $('sound').onclick = function () {
    var Context = window.AudioContext || window.webkitAudioContext;
    audio = audio || new Context();
    audio.resume().then(function () { $('sound').textContent = 'Sound on (test)'; beep(); });
  };

  // ---- phone notifications ----

  var isIPhone = /iPhone|iPad/.test(navigator.userAgent);
  var installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;

  // Shows this phone's state on the button, with a line of help if it cannot subscribe.
  function notifyState(label, help, canTap) {
    $('notify').hidden = false;
    $('notify').textContent = label;
    $('notify').disabled = !canTap;
    $('notifyHelp').textContent = help || '';
    $('notifyHelp').hidden = !help;
  }

  function showSubscribed() {
    if (Notification.permission === 'denied') {
      notifyState('Notifications blocked', 'Allow notifications for this site in the phone settings, then reload.');
    } else if (subscription) notifyState('Notifications on', '', true);
    else notifyState('Enable notifications', '', true);
  }

  function setUpPush() {
    if (!window.isSecureContext) return notifyState('Notifications off', 'Notifications need an HTTPS address.');
    if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
      return notifyState('Notifications off', isIPhone && !installed
        ? 'On iPhone: tap Share, then Add to Home Screen, and open Tableside from there.'
        : 'This browser does not support notifications.');
    }
    Promise.all([request('/push/key'), navigator.serviceWorker.register('/staff/sw.js', { scope: '/staff' })])
      .then(function (results) {
        pushKey = results[0].publicKey;
        worker = results[1];
        if (!pushKey) return notifyState('Notifications off', 'The server has no push keys yet.');
        return worker.pushManager.getSubscription().then(function (found) {
          subscription = found;
          if (found && Notification.permission === 'granted') {
            return request('/push/subscribe', 'POST', found.toJSON()).then(showSubscribed);
          }
          subscription = null;
          showSubscribed();
        });
      }).catch(function () { notifyState('Notifications off', 'Could not set up notifications. Reload to try again.'); });
  }

  function keyBytes(base64url) {
    var text = atob(base64url.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(text, function (c) { return c.charCodeAt(0); });
  }

  function subscribe() {
    // iPhones only allow this question directly from a tap.
    return Notification.requestPermission().then(function (permission) {
      if (permission !== 'granted') return;
      return navigator.serviceWorker.ready.then(function () {
        return worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) });
      }).then(function (created) {
        return request('/push/subscribe', 'POST', created.toJSON()).then(function () { subscription = created; });
      });
    });
  }

  function unsubscribe() {
    if (!subscription) return Promise.resolve();
    var old = subscription;
    return request('/push/unsubscribe', 'POST', { endpoint: old.endpoint }).then(function () {
      subscription = null;
      return old.unsubscribe();
    });
  }

  $('notify').onclick = function () {
    $('notify').disabled = true;
    (subscription ? unsubscribe() : subscribe()).then(showSubscribed).catch(function () {
      showSubscribed();
      $('notice').textContent = 'Could not change notifications. Try again.';
    });
  };

  // ---- data ----

  function addTicket(ticket) {
    if (ticket.status === 'done') { tickets.delete(ticket.id); return false; }
    tickets.set(ticket.id, ticket);
    var key = 't' + ticket.id;
    var isNew = !known.has(key);
    known.add(key);
    return isNew && ticket.status === 'open';
  }

  function addMessage(message) {
    var chat = chats.get(message.tableId);
    if (!chat) chats.set(message.tableId, (chat = { label: message.tableLabel, messages: new Map() }));
    chat.messages.set(message.id, message);
    var key = 'm' + message.id;
    var isNew = !known.has(key);
    known.add(key);
    return isNew && message.sender === 'guest';
  }

  // Loads the whole current picture. Used on start, after a reconnect and as a regular check,
  // so nothing is missed after a drop.
  function sync() {
    if (!active || syncing) return;
    syncing = true;
    var before = version;
    Promise.all([request('/tickets'), request('/chats'), request('/guard')]).then(function (results) {
      setOnline(true);
      if (!active) return;
      if (before !== version) return setTimeout(sync, 500); // something changed meanwhile
      clockSkew = results[0].now - Date.now();
      var fresh = false;
      tickets.clear();
      chats.clear();
      results[0].tickets.forEach(function (t) { fresh = addTicket(t) || fresh; });
      results[1].messages.forEach(function (m) { fresh = addMessage(m) || fresh; });
      if (fresh && loaded) alertStaff();
      loaded = true;
      render();
      renderGuard(results[2]);
    }).catch(function (error) {
      if (error !== 401) setOnline(false);
    }).finally(function () { syncing = false; });
  }

  // ---- connection ----

  function setOnline(ok) {
    serverOk = ok;
    var online = ok && !!socket && socket.readyState === 1;
    $('status').className = online ? 'online' : '';
    $('status').textContent = online ? 'Live' : ok ? 'Checking every 5s' : 'Offline';
    $('offline').hidden = ok;
  }

  function connect() {
    clearTimeout(retryTimer);
    if (!active || (socket && socket.readyState < 2)) return;
    var scheme = location.protocol === 'https:' ? 'wss://' : 'ws://';
    var current = socket = new WebSocket(scheme + location.host + '/ws');
    current.onmessage = function (raw) {
      if (!active) return;
      var event = JSON.parse(raw.data);
      if (event.type === 'ready') { retryMs = 1000; setOnline(true); return sync(); }
      version++;
      var fresh = false;
      if (event.type === 'ticket.created' || event.type === 'ticket.updated') fresh = addTicket(event.data);
      else if (event.type === 'message.created') fresh = addMessage(event.data);
      else sync();
      if (fresh) alertStaff();
      render();
    };
    current.onclose = function () {
      if (current !== socket || !active) return;
      setOnline(serverOk);
      sync(); // also shows the sign-in form if the session ended
      retryTimer = setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, 15000);
    };
  }

  // ---- drawing ----

  function element(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function waiting(ticket) {
    return Math.max(0, Math.floor((Date.now() + clockSkew - ticket.createdAt) / 1000));
  }

  function urgency(ticket) {
    if (ticket.status === 'seen') return 'seen';
    if (ticket.type === 'menu') return 'menu'; // low priority
    var seconds = waiting(ticket);
    return seconds >= 300 ? 'late' : seconds >= 120 ? 'warn' : 'open';
  }

  function age(ticket) {
    var seconds = waiting(ticket);
    var text = seconds < 60 ? seconds + 's' : Math.floor(seconds / 60) + 'm';
    return 'Waiting ' + text + (ticket.status === 'seen' ? ' · seen' : '');
  }

  function act(ticket, action, button) {
    button.disabled = true;
    request('/tickets/' + ticket.id + '/' + action, 'POST').then(function (result) {
      version++;
      addTicket(result.ticket);
      $('notice').textContent = '';
      render();
    }).catch(function () {
      button.disabled = false;
      $('notice').textContent = 'Could not update the request. Try again.';
    });
  }

  // Cards are kept and updated in place, so a button is never replaced under a finger.
  var cards = new Map(); // id -> { node, age, seen, status }

  function card(ticket) {
    var entry = cards.get(ticket.id);
    if (entry) return entry;
    var node = element('li');
    var seen = element('button', '', 'Seen');
    var done = element('button', 'primary', 'Done');
    var actions = element('div', 'actions');
    var time = element('span', 'age');
    seen.type = done.type = 'button';
    seen.onclick = function () { act(ticket, 'seen', seen); };
    done.onclick = function () { act(ticket, 'done', done); };
    actions.append(seen, done);
    node.append(element('span', 'table', ticket.tableLabel), element('span', 'type', TYPES[ticket.type]), time, actions);
    entry = { node: node, age: time, seen: seen };
    cards.set(ticket.id, entry);
    return entry;
  }

  function renderBoard() {
    var board = $('board');
    var sorted = Array.from(tickets.values()).sort(function (a, b) { return b.id - a.id; });
    cards.forEach(function (entry, id) {
      if (!tickets.has(id)) { entry.node.remove(); cards.delete(id); }
    });
    sorted.forEach(function (ticket, index) {
      var entry = card(ticket);
      entry.node.className = 'ticket ' + urgency(ticket);
      entry.age.textContent = age(ticket);
      entry.seen.hidden = ticket.status !== 'open';
      if (board.children[index] !== entry.node) board.insertBefore(entry.node, board.children[index] || null);
    });
    $('empty').hidden = sorted.length > 0;
  }

  // Read markers are kept on this device.
  function readUpTo(tableId) { return Number(localStorage.getItem('read:' + tableId)) || 0; }

  function unread(tableId) {
    var count = 0;
    var mark = readUpTo(tableId);
    Array.from(chats.get(tableId).messages.values())
      .sort(function (a, b) { return a.id - b.id; })
      .forEach(function (m) {
        if (m.sender === 'staff') count = 0; // answered
        else if (m.id > mark) count++;
      });
    return count;
  }

  function lastId(chat) { return Math.max.apply(null, Array.from(chat.messages.keys())); }

  function renderChats() {
    if (selected !== null && !chats.has(selected)) selected = null; // table was reset
    var thread = selected !== null && chats.get(selected);
    if (thread && !document.hidden) localStorage.setItem('read:' + selected, lastId(thread));

    var list = $('chats');
    var focused = document.activeElement && document.activeElement.dataset.table;
    list.textContent = '';
    Array.from(chats.keys())
      .sort(function (a, b) { return lastId(chats.get(b)) - lastId(chats.get(a)); })
      .forEach(function (tableId) {
        var button = element('button', '', chats.get(tableId).label);
        button.type = 'button';
        button.dataset.table = tableId;
        button.setAttribute('aria-pressed', tableId === selected);
        var count = unread(tableId);
        if (count) button.append(element('span', 'badge', count));
        button.onclick = function () { selected = tableId; render(); $('reply').value = ''; };
        var item = element('li');
        item.append(button);
        list.append(item);
        if (focused === String(tableId)) button.focus();
      });
    $('noChats').hidden = chats.size > 0;

    $('thread').hidden = !thread;
    if (!thread) return;
    $('threadTitle').textContent = thread.label;
    var messages = $('messages');
    var count = thread.messages.size;
    if (messages.dataset.shown === selected + ':' + lastId(thread) + ':' + count) return;
    messages.dataset.shown = selected + ':' + lastId(thread) + ':' + count;
    messages.textContent = '';
    Array.from(thread.messages.values())
      .sort(function (a, b) { return a.id - b.id; })
      .forEach(function (m) { messages.append(element('li', m.sender, m.body)); });
    messages.scrollTop = messages.scrollHeight;
  }

  function render() {
    renderBoard();
    renderChats();
    var pending = Array.from(tickets.values()).filter(function (t) { return t.status === 'open'; }).length;
    chats.forEach(function (chat, tableId) { pending += unread(tableId); });
    document.title = (pending ? '(' + pending + ') ' : '') + TITLE;
  }

  // ---- spam control ----

  function guardRow(list, text, label, path, method, body, question) {
    var item = element('li');
    var button = element('button', '', label);
    button.type = 'button';
    button.onclick = function () {
      if (question && !confirm(question)) return;
      button.disabled = true;
      request(path, method, body).then(function () {
        version++;
        sync();
      }).catch(function () {
        button.disabled = false;
        $('notice').textContent = 'Could not change that. Try again.';
      });
    };
    item.append(element('span', '', text), button);
    list.append(item);
  }

  function renderGuard(state) {
    // Redrawn only on a change, so a button is never replaced under a finger.
    var next = JSON.stringify([state.muted, state.phones, state.blocked]);
    if (next === guardShown) return;
    guardShown = next;
    $('muted').textContent = '';
    state.muted.forEach(function (t) {
      guardRow($('muted'), t.tableLabel + ' muted', 'Unmute', '/tables/' + t.tableId + '/unmute', 'POST');
    });
    var list = $('phoneList');
    list.textContent = '';
    state.phones.forEach(function (p) {
      var name = p.tableLabel + ' · phone ' + p.device.slice(0, 4);
      guardRow(list, name + ' · ' + p.requests + ' sent', 'Block', '/blocked', 'POST',
        { device: p.device, tableId: p.tableId }, 'Block ' + name + '? It can no longer call or chat.');
    });
    state.blocked.forEach(function (p) {
      guardRow(list, p.tableLabel + ' · phone ' + p.device.slice(0, 4) + ' · blocked', 'Unblock',
        '/blocked/' + p.device, 'DELETE');
    });
    $('phones').hidden = !state.phones.length && !state.blocked.length;
  }

  // ---- screen ----

  function keepAwake() {
    if (!navigator.wakeLock || document.hidden || (wakeLock && !wakeLock.released)) return;
    navigator.wakeLock.request('screen').then(function (lock) { wakeLock = lock; }).catch(function () {});
  }

  // ---- start ----

  $('login').onsubmit = function (e) {
    e.preventDefault();
    $('loginError').textContent = '';
    request('/login', 'POST', { email: $('email').value, password: $('password').value }).then(function () {
      $('password').value = '';
      start();
    }).catch(function (error) {
      $('loginError').textContent = error === 401 ? 'Wrong email or password.'
        : error === 429 ? 'Too many attempts. Wait a minute.' : 'Could not sign in. Try again.';
    });
  };

  $('logout').onclick = function () {
    // A signed-out phone should stop buzzing. A failure here must not block signing out.
    unsubscribe().catch(function () {}).then(function () { return request('/logout', 'POST'); }).then(showLogin).catch(function () {
      $('notice').textContent = 'Could not sign out. Try again.';
    });
  };

  $('replyForm').onsubmit = function (e) {
    e.preventDefault();
    var text = $('reply').value.trim();
    var table = selected;
    if (!text || table === null || $('send').disabled) return;
    $('send').disabled = true;
    request('/tables/' + table + '/messages', 'POST', { body: text }).then(function (result) {
      version++;
      addMessage(result.message);
      if (selected === table && $('reply').value.trim() === text) $('reply').value = '';
      $('notice').textContent = '';
      render();
    }).catch(function () {
      $('notice').textContent = 'Reply not sent. Try again.';
    }).finally(function () { $('send').disabled = false; });
  };

  setInterval(function () { if (active) render(); }, 1000);               // waiting times
  setInterval(function () {
    if (active && (!socket || socket.readyState !== 1)) sync();           // fallback
  }, 5000);
  setInterval(sync, 20000);                                               // notices a silent drop
  addEventListener('offline', function () { setOnline(false); });
  addEventListener('online', function () { connect(); sync(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden || !active) return;
    keepAwake();
    connect();
    sync();
    render();
  });
  document.addEventListener('click', keepAwake);

  start();
})();
