const test = require('node:test');
const assert = require('node:assert/strict');
const { SERVIDOR_OFICIAL, resolverServidor, decidirDestino, permisoConcedido } = require('../src/navegacion.cjs');

test('usa el servidor oficial si no se indica otro', () => {
  assert.equal(resolverServidor(undefined), SERVIDOR_OFICIAL);
  assert.equal(resolverServidor(''), SERVIDOR_OFICIAL);
});

test('acepta un servidor propio con https, o local sin https', () => {
  assert.equal(resolverServidor('https://kustodia.empresa.com/entrar'), 'https://kustodia.empresa.com');
  assert.equal(resolverServidor('http://localhost:3000'), 'http://localhost:3000');
});

test('rechaza servidores sin https y direcciones inválidas', () => {
  for (const malo of ['http://empresa.com', 'file:///etc/passwd', 'kustodia']) assert.throws(() => resolverServidor(malo), /https/);
});

test('Kustodia y las pasarelas de pago quedan en la ventana', () => {
  for (const url of [`${SERVIDOR_OFICIAL}/activos`, 'https://checkout.wompi.co/p/?a=1', 'https://checkout.stripe.com/c/pay']) {
    assert.equal(decidirDestino(url, SERVIDOR_OFICIAL), 'ventana');
  }
});

test('lo demás sale al navegador y lo peligroso se bloquea', () => {
  for (const url of ['https://maps.google.com', 'mailto:a@b.co', `${SERVIDOR_OFICIAL}.malo.com/`, 'http://checkout.wompi.co/p/']) {
    assert.equal(decidirDestino(url, SERVIDOR_OFICIAL), 'navegador');
  }
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'ms-msdt:/id', 'no es una url']) {
    assert.equal(decidirDestino(url, SERVIDOR_OFICIAL), 'bloquear');
  }
});

test('solo Kustodia recibe la cámara', () => {
  assert.equal(permisoConcedido('media', `${SERVIDOR_OFICIAL}/escanear`, SERVIDOR_OFICIAL), true);
  assert.equal(permisoConcedido('media', 'https://checkout.wompi.co', SERVIDOR_OFICIAL), false);
  assert.equal(permisoConcedido('usb', SERVIDOR_OFICIAL, SERVIDOR_OFICIAL), false);
});
