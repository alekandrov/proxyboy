// Escenarios: sets de respuestas Map Local agrupados por casuística, cargados desde archivos JSON.
// Cada archivo es una casuística con varios escenarios; se activa uno a la vez y sus reglas
// tienen prioridad sobre las reglas Map Local propias.
//
// Formato del archivo:
// {
//   "name": "Checkout",
//   "baseUrl": "https://api.example.com",          // opcional: se antepone a las URLs que empiezan con "/"
//   "shared": [ { "method": "GET", "url": "/1/status*", "body": { ... } } ],   // opcional: en todos los escenarios
//   "scenarios": [
//     { "id": "pago-ok", "name": "Pago aprobado", "rules": [
//       { "method": "GET", "url": "/1/orders*", "status": 200, "body": [ ... ] }
//     ] }
//   ]
// }
//
// `body` puede ser un objeto/array (se serializa como JSON) o un string. En el body se pueden usar
// fechas relativas a hoy, que se resuelven al activar el escenario:
//   {{date:+3d}}      → 2026-12-18
//   {{datetime:-3d}}  → 2026-12-12T00:00:00-03:00  (medianoche, con el offset del equipo)
const fs = require('fs');
const path = require('path');

const DEFAULT_HEADERS = [['Content-Type', 'application/json; charset=utf-8']];

const pad = (n) => String(n).padStart(2, '0');

function shiftedDate(now, days) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function formatDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatDateTime(d) {
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return `${formatDate(d)}T00:00:00${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

// Reemplaza {{date:±Nd}} y {{datetime:±Nd}} por fechas relativas a `now`
function resolveTokens(text, now = new Date()) {
  return String(text).replace(/\{\{\s*(date|datetime)\s*(?::\s*([+-]?\d+)\s*d)?\s*\}\}/g, (_m, kind, days) => {
    const d = shiftedDate(now, Number(days || 0));
    return kind === 'date' ? formatDate(d) : formatDateTime(d);
  });
}

function normalizeHeaders(headers) {
  if (!headers) return DEFAULT_HEADERS.map((h) => [...h]);
  if (Array.isArray(headers)) return headers.map(([k, v]) => [String(k), String(v)]);
  return Object.entries(headers).map(([k, v]) => [k, String(v)]);
}

function resolveUrl(url, baseUrl) {
  const u = String(url || '').trim();
  if (baseUrl && u.startsWith('/')) return String(baseUrl).replace(/\/+$/, '') + u;
  return u;
}

// Convierte las reglas de un escenario al formato Map Local del proxy
function toMapLocalRules(group, scenario, now = new Date()) {
  const rules = [...(scenario.rules || []), ...(group.shared || [])];
  return rules.map((r, i) => {
    const body = r.body === undefined || r.body === null ? ''
      : typeof r.body === 'string' ? r.body : JSON.stringify(r.body, null, 2);
    return {
      id: `scenario:${group.id}:${scenario.id}:${i}`,
      enabled: true,
      method: (r.method || '*').toUpperCase(),
      url: resolveUrl(r.url, group.baseUrl),
      status: Number(r.status || 200),
      headers: normalizeHeaders(r.headers),
      body: resolveTokens(body, now),
      scenario: true,
    };
  });
}

function validateGroup(raw, file) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('el archivo tiene que ser un objeto JSON');
  if (!Array.isArray(raw.scenarios) || !raw.scenarios.length) throw new Error('falta "scenarios" (lista no vacía)');
  const id = path.basename(file, path.extname(file));
  const seen = new Set();
  const scenarios = raw.scenarios.map((s, i) => {
    if (!s || !Array.isArray(s.rules)) throw new Error(`el escenario #${i + 1} no tiene "rules"`);
    const sid = String(s.id || `escenario-${i + 1}`);
    if (seen.has(sid)) throw new Error(`id de escenario repetido: ${sid}`);
    seen.add(sid);
    s.rules.forEach((r, j) => {
      if (!r || !r.url) throw new Error(`la regla #${j + 1} de "${sid}" no tiene "url"`);
    });
    return { id: sid, name: String(s.name || sid), description: s.description ? String(s.description) : '', rules: s.rules };
  });
  return {
    id, file, name: String(raw.name || id), baseUrl: raw.baseUrl || '', shared: Array.isArray(raw.shared) ? raw.shared : [], scenarios,
  };
}

// Lee todos los .json de la carpeta. Los archivos inválidos vuelven en `errors` sin frenar al resto.
function loadScenarioDir(dir) {
  const groups = [];
  const errors = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.json')).sort(); } catch { /* carpeta inexistente */ }
  for (const f of files) {
    const file = path.join(dir, f);
    try {
      groups.push(validateGroup(JSON.parse(fs.readFileSync(file, 'utf8')), file));
    } catch (e) {
      errors.push({ file, message: e.message });
    }
  }
  return { groups, errors };
}

// `active` = "grupo/escenario"
function findScenario(groups, active) {
  if (!active) return null;
  const [gid, ...rest] = String(active).split('/');
  const sid = rest.join('/');
  const group = groups.find((g) => g.id === gid);
  const scenario = group && group.scenarios.find((s) => s.id === sid);
  return scenario ? { group, scenario } : null;
}

module.exports = {
  resolveTokens, toMapLocalRules, validateGroup, loadScenarioDir, findScenario,
};
