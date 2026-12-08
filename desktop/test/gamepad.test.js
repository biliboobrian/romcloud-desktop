const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pickTarget, nearest, padFamily, detectFamily, buttonLabel } = require('../src/renderer/gamepad');

const box = (id, left, top, width = 100, height = 100) => ({ id, rect: { left, top, width, height } });

// Deux rangées de trois cartes, et un bouton au-dessus à droite.
const grid = [
  box('a1', 0, 200), box('a2', 120, 200), box('a3', 240, 200),
  box('b1', 0, 320), box('b2', 120, 320), box('b3', 240, 320),
  box('top', 300, 0, 80, 30),
];
const from = (id) => grid.find((c) => c.id === id).rect;
const others = (id) => grid.filter((c) => c.id !== id);

test('reste dans la rangée ou la colonne', () => {
  assert.equal(pickTarget(from('a1'), others('a1'), 'right').id, 'a2');
  assert.equal(pickTarget(from('a2'), others('a2'), 'down').id, 'b2');
  assert.equal(pickTarget(from('b3'), others('b3'), 'left').id, 'b2');
  assert.equal(pickTarget(from('b1'), others('b1'), 'up').id, 'a1');
});

test('rien dans cette direction', () => {
  assert.equal(pickTarget(from('a3'), others('a3'), 'right'), null);
  assert.equal(pickTarget(from('b2'), others('b2'), 'down'), null);
});

test('rangée du haut -> bouton au-dessus', () => {
  assert.equal(pickTarget(from('a3'), others('a3'), 'up').id, 'top');
  // Hors du cône : seulement sans restriction (repli pour haut / bas).
  assert.equal(pickTarget(from('a1'), others('a1'), 'up'), null);
  assert.equal(pickTarget(from('a1'), others('a1'), 'up', false).id, 'top');
});

test('focus perdu : élément le plus proche', () => {
  assert.equal(nearest({ left: 130, top: 330, width: 10, height: 10 }, grid).id, 'b2');
});

test('famille de la manette : PlayStation reconnue, Xbox par défaut', () => {
  assert.equal(padFamily('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)'), 'ps');
  assert.equal(padFamily('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), 'ps');
  assert.equal(padFamily('054c-05c4-Wireless Controller'), 'ps');
  assert.equal(padFamily('Xbox 360 Controller (XInput STANDARD GAMEPAD)'), 'xbox');
  assert.equal(padFamily('Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)'), 'nintendo');
  assert.equal(padFamily(''), 'xbox');
  assert.equal(padFamily(undefined), 'xbox');
});

test('famille sûre : fabricant connu, sinon null (fenêtre de choix)', () => {
  assert.equal(detectFamily('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)'), 'xbox');
  assert.equal(detectFamily('8BitDo Pro 2 (STANDARD GAMEPAD Vendor: 2dc8 Product: 6006)'), null);
  // XInput : fabricants relevés par l'application (PS3 par DsHidMini : Sony).
  const xinput = 'Xbox 360 Controller (XInput STANDARD GAMEPAD)';
  assert.equal(detectFamily(xinput), null);
  assert.equal(detectFamily(xinput, [0x054c]), 'ps');
  assert.equal(detectFamily(xinput, [0x045e]), 'xbox');
  assert.equal(detectFamily(xinput, [0x045e, 0x054c]), null);
  assert.equal(detectFamily(xinput, [0x2dc8]), null);
  assert.equal(detectFamily(xinput, []), null);
});

test('noms des boutons selon la manette', () => {
  assert.deepEqual(['A', 'B', 'X', 'Y', 'LB', 'RB', 'START'].map((b) => buttonLabel('ps', b)), ['✕', '○', '□', '△', 'L1', 'R1', 'Options']);
  assert.deepEqual(['A', 'B', 'X', 'Y', 'LB', 'RB', 'START'].map((b) => buttonLabel('xbox', b)), ['A', 'B', 'X', 'Y', 'LB', 'RB', 'Start']);
  assert.deepEqual(['A', 'B', 'X', 'Y', 'LB', 'RB', 'START'].map((b) => buttonLabel('nintendo', b)), ['B', 'A', 'Y', 'X', 'L', 'R', '+']);
  assert.equal(buttonLabel('inconnue', 'A'), 'A');
});
