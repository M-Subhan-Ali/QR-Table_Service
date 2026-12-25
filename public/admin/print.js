(function () {
  var $ = function (id) { return document.getElementById(id); };
  $('print').onclick = function () { window.print(); };

  function element(tag, text) {
    var node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  fetch('/api/admin/qr-codes', { cache: 'no-store' }).then(function (response) {
    if (!response.ok) throw new Error('Sign in as an admin at /admin, then reload this page.');
    return response.json();
  }).then(function (result) {
    result.codes.forEach(function (code) {
      var card = element('figure', '');
      var image = element('img', '');
      image.src = 'data:image/svg+xml,' + encodeURIComponent(code.svg);
      image.alt = 'QR code for ' + code.label;
      card.append(element('h2', result.restaurant), image, element('p', code.label),
        element('small', 'Scan to call a waiter or ask for the bill'));
      $('cards').append(card);
    });
    $('status').textContent = result.codes.length + ' codes'
      + (result.codes.length ? ' pointing to ' + new URL(result.codes[0].url).origin : '');
  }).catch(function (error) { $('status').textContent = error.message; });
})();
