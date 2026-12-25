(function () {
  var $ = function (id) { return document.getElementById(id); };
  var menuUrl = null;

  function request(path, method, body, type) {
    var options = { method: method || 'GET', cache: 'no-store' };
    if (body !== undefined) {
      options.headers = { 'content-type': type || 'application/json' };
      options.body = type ? body : JSON.stringify(body);
    }
    return fetch('/api' + path, options).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (result) {
        if (response.ok) return result;
        if (response.status === 401 && path !== '/staff/login') showLogin('');
        if (response.status === 403) showLogin('This account is not an admin.');
        throw new Error(response.status === 413 ? 'That file is over 15 MB.' : result.error || result.message || 'Something went wrong.');
      });
    });
  }

  function notice(text) {
    $('notice').textContent = text;
    $('notice').hidden = !text;
  }

  function showLogin(message) {
    $('admin').hidden = true;
    $('login').hidden = false;
    $('loginError').textContent = message;
  }

  // Runs a change, then reloads what is on screen.
  function change(promise, done) {
    notice('');
    return promise.then(function (result) {
      if (done) notice(done(result));
      return load().then(function () { return true; });
    }).catch(function (error) { notice(error.message); return false; });
  }

  function element(tag, text, className) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, onClick) {
    var node = element('button', text);
    node.type = 'button';
    node.onclick = onClick;
    return node;
  }

  function row(list, label, buttons) {
    var item = element('li');
    var actions = element('div', undefined, 'actions');
    actions.append.apply(actions, buttons);
    item.append(label, actions);
    list.append(item);
  }

  function tableRow(table) {
    var path = '/admin/tables/' + table.id;
    var label = element('span');
    var link = element('a', 'open page');
    var download = element('a', 'QR (SVG)');
    link.href = table.url;
    link.target = '_blank';
    link.rel = 'noreferrer';
    download.href = '/api' + path + '/qr.svg';
    label.append(element('b', table.label), ' · ', link, ' · ', download);
    row($('tables'), label, [
      button('Rename', function () {
        var name = prompt('New name for ' + table.label, table.label);
        if (name && name.trim()) change(request(path, 'PATCH', { label: name }));
      }),
      button('Reset', function () {
        if (confirm('Reset ' + table.label + '? Open requests are closed and the chat is cleared.')) {
          change(request(path + '/reset', 'POST'), function () { return table.label + ' was reset.'; });
        }
      }),
      button('New QR', function () {
        if (confirm('Make a new QR code for ' + table.label + '? The printed one stops working.')) {
          change(request(path + '/rotate', 'POST'), function () { return 'New code made. Print ' + table.label + ' again.'; });
        }
      }),
      button('Remove', function () {
        if (confirm('Remove ' + table.label + '? Its QR code stops working.')) change(request(path, 'DELETE'));
      }),
    ]);
  }

  function staffRow(member, me) {
    var path = '/admin/staff/' + member.id;
    var label = element('span', member.email + ' (' + member.role + (member.disabled ? ', disabled' : '') + ')');
    var buttons = [button('Set password', function () {
      var password = prompt('New password for ' + member.email + ' (8 characters or more)');
      if (password) change(request(path + '/password', 'POST', { password: password }),
        function () { return 'Password changed.'; });
    })];
    if (member.id !== me) {
      buttons.push(button(member.disabled ? 'Enable' : 'Disable', function () {
        change(request(path + (member.disabled ? '/enable' : '/disable'), 'POST'));
      }));
    }
    row($('staff'), label, buttons);
  }

  function ticketRow(ticket) {
    var types = { call: 'Call waiter', bill: 'Bill', menu: 'Menu' };
    var label = element('span', ticket.tableLabel + ' · ' + types[ticket.type] + ' · ' + ticket.status);
    row($('tickets'), label, [button('Mark done', function () {
      change(request('/staff/tickets/' + ticket.id + '/done', 'POST'));
    })]);
  }

  function load() {
    return Promise.all([request('/admin/overview'), request('/staff/tickets')]).then(function (results) {
      var overview = results[0];
      $('login').hidden = true;
      $('admin').hidden = false;
      $('restaurant').textContent = overview.restaurant.name;

      ['tickets', 'tables', 'staff'].forEach(function (id) { $(id).textContent = ''; });
      results[1].tickets.forEach(ticketRow);
      $('noTickets').hidden = results[1].tickets.length > 0;
      overview.tables.forEach(tableRow);
      overview.staff.forEach(function (member) { staffRow(member, overview.me); });

      var first = overview.tables[0];
      $('addressHint').textContent = first
        ? 'QR codes point to ' + new URL(first.url).origin + '. Check this is the right address before printing.'
        : 'No tables yet.';
      menuUrl = overview.restaurant.menuUrl;
      $('currentMenu').textContent = !menuUrl ? 'No menu set.'
        : menuUrl.indexOf('/menu/') === 0 ? 'Guests see the uploaded PDF.' : 'Guests are sent to ' + menuUrl;
      $('menuUrl').value = menuUrl && menuUrl.indexOf('/menu/') !== 0 ? menuUrl : '';
    });
  }

  function onSubmit(id, handler) {
    $(id).onsubmit = function (e) { e.preventDefault(); handler(); };
  }

  onSubmit('login', function () {
    request('/staff/login', 'POST', { email: $('email').value, password: $('password').value }).then(function () {
      $('password').value = '';
      return load();
    }).catch(function (error) { if ($('loginError').textContent === '') $('loginError').textContent = error.message; });
    $('loginError').textContent = '';
  });

  onSubmit('addTable', function () {
    change(request('/admin/tables', 'POST', { label: $('tableLabel').value }))
      .then(function (ok) { if (ok) $('tableLabel').value = ''; });
  });

  onSubmit('addRange', function () {
    change(request('/admin/tables/range', 'POST', { from: Number($('from').value), to: Number($('to').value) }),
      function (result) { return result.added + ' tables added.'; });
  });

  onSubmit('menuLink', function () {
    change(request('/admin/menu', 'PUT', { url: $('menuUrl').value }), function () { return 'Menu saved.'; });
  });

  onSubmit('menuFile', function () {
    var file = $('pdf').files[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) return notice('That file is over 15 MB.');
    notice('Uploading…');
    change(request('/admin/menu', 'PUT', file, 'application/pdf'), function () { return 'Menu uploaded.'; })
      .then(function (ok) { if (ok) $('pdf').value = ''; });
  });

  $('removeMenu').onclick = function () {
    if (menuUrl && confirm('Remove the menu?')) change(request('/admin/menu', 'PUT', { url: '' }));
  };

  onSubmit('addStaff', function () {
    var account = { email: $('staffEmail').value, password: $('staffPassword').value, role: $('role').value };
    change(request('/admin/staff', 'POST', account), function () { return 'Account added.'; })
      .then(function (ok) { if (ok) $('addStaff').reset(); });
  });

  $('logout').onclick = function () {
    request('/staff/logout', 'POST').then(function () { showLogin(''); }).catch(function (error) { notice(error.message); });
  };

  load().catch(function (error) {
    if ($('login').hidden) showLogin(error.message);
  });
})();
