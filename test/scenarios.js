// Tests de escenarios: fechas relativas, conversión a Map Local, validación y carga de carpeta.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  resolveTokens, toMapLocalRules, validateGroup, loadScenarioDir, findScenario,
} = require('../src/main/scenarios');
const { findRule } = require('../src/main/rules');

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✔ ${name}`);
  } catch (e) {
    console.error(`  ✖ ${name}\n    ${e.stack}`);
    process.exitCode = 1;
  }
}

const now = new Date(2026, 11, 15, 14, 30); // 15/12/2026 local

check('resuelve {{date}} con desplazamiento en días', () => {
  assert.strictEqual(resolveTokens('{{date}}', now), '2026-12-15');
  assert.strictEqual(resolveTokens('{{date:+3d}}', now), '2026-12-18');
  assert.strictEqual(resolveTokens('{{date:-20d}}', now), '2026-11-25');
});

check('resuelve {{datetime}} a medianoche con offset', () => {
  assert.match(resolveTokens('{{datetime:-3d}}', now), /^2026-12-12T00:00:00[+-]\d{2}:\d{2}$/);
});

check('deja intacto el texto sin tokens', () => {
  assert.strictEqual(resolveTokens('{"a":"{{otro}}"}', now), '{"a":"{{otro}}"}');
});

const group = validateGroup({
  name: 'Demo',
  baseUrl: 'https://api.example.com/',
  shared: [{ url: '/1/status*', body: { ok: true } }],
  scenarios: [
    { id: 'a', name: 'A', rules: [{ method: 'get', url: '/1/items', body: [{ due: '{{date:+1d}}' }] }] },
    { id: 'b', name: 'B', rules: [{ url: 'https://other.example.com/x', status: 500, body: 'boom', headers: { 'X-A': 1 } }] },
  ],
}, '/tmp/demo.json');

check('convierte un escenario en reglas Map Local', () => {
  const rules = toMapLocalRules(group, group.scenarios[0], now);
  assert.strictEqual(rules.length, 2);
  assert.strictEqual(rules[0].method, 'GET');
  assert.strictEqual(rules[0].url, 'https://api.example.com/1/items');
  assert.strictEqual(rules[0].status, 200);
  assert.deepStrictEqual(JSON.parse(rules[0].body), [{ due: '2026-12-16' }]);
  assert.deepStrictEqual(rules[0].headers, [['Content-Type', 'application/json; charset=utf-8']]);
  assert.strictEqual(rules[1].url, 'https://api.example.com/1/status*');
  assert.ok(rules.every((r) => r.enabled));
});

check('respeta URL absoluta, status, body string y headers', () => {
  const [r] = toMapLocalRules(group, group.scenarios[1], now);
  assert.strictEqual(r.url, 'https://other.example.com/x');
  assert.strictEqual(r.status, 500);
  assert.strictEqual(r.body, 'boom');
  assert.deepStrictEqual(r.headers, [['X-A', '1']]);
});

check('el proxy encuentra la regla del escenario', () => {
  const rules = toMapLocalRules(group, group.scenarios[0], now);
  assert.ok(findRule(rules, 'GET', 'https://api.example.com/1/items'));
  assert.ok(findRule(rules, 'GET', 'https://api.example.com/1/status?x=1'));
  assert.ok(!findRule(rules, 'POST', 'https://api.example.com/1/items'));
});

check('rechaza archivos inválidos', () => {
  assert.throws(() => validateGroup([], 'x.json'), /objeto/);
  assert.throws(() => validateGroup({ scenarios: [] }, 'x.json'), /scenarios/);
  assert.throws(() => validateGroup({ scenarios: [{ id: 'a', rules: [{}] }] }, 'x.json'), /url/);
  assert.throws(() => validateGroup({ scenarios: [{ id: 'a', rules: [] }, { id: 'a', rules: [] }] }, 'x.json'), /repetido/);
});

check('carga la carpeta y reporta los archivos con errores', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proxyboy-scenarios-'));
  fs.writeFileSync(path.join(dir, 'checkout.json'), JSON.stringify({ name: 'Checkout', scenarios: [{ id: 'pago-ok', rules: [{ url: '/x' }] }] }));
  fs.writeFileSync(path.join(dir, 'roto.json'), '{ no es json');
  fs.writeFileSync(path.join(dir, 'notas.txt'), 'ignorado');
  const { groups, errors } = loadScenarioDir(dir);
  assert.deepStrictEqual(groups.map((g) => g.id), ['checkout']);
  assert.strictEqual(errors.length, 1);
  assert.ok(findScenario(groups, 'checkout/pago-ok'));
  assert.strictEqual(findScenario(groups, 'checkout/otro'), null);
  assert.strictEqual(findScenario(groups, null), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

check('carpeta inexistente: sin escenarios ni errores', () => {
  assert.deepStrictEqual(loadScenarioDir('/no/existe/proxyboy'), { groups: [], errors: [] });
});

check('los ejemplos versionados son válidos', () => {
  const dir = path.join(__dirname, '..', 'scenarios');
  const examples = fs.readdirSync(dir).filter((f) => /^ejemplo-.*\.json$/.test(f));
  assert.ok(examples.length > 0, 'no hay ejemplos en scenarios/');
  for (const f of examples) {
    const g = validateGroup(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), f);
    for (const s of g.scenarios) toMapLocalRules(g, s, now).forEach((r) => assert.ok(!/\{\{/.test(r.body), `${f}: token sin resolver`));
  }
});

console.log(`\n${passed} tests de escenarios OK`);
