// Run: node --experimental-strip-types lib/client/swr-cache.selfcheck.mjs
import assert from "node:assert/strict";

// sessionStorage mínimo (el caché lo usa si existe).
class MemoryStorage {
  #map = new Map();
  get length() { return this.#map.size; }
  key(index) { return [...this.#map.keys()][index] ?? null; }
  getItem(key) { return this.#map.has(key) ? this.#map.get(key) : null; }
  setItem(key, value) { this.#map.set(key, String(value)); }
  removeItem(key) { this.#map.delete(key); }
}
const storage = new MemoryStorage();
// Object.keys(sessionStorage) en el navegador lista las claves; el proxy las expone igual.
const proxy = new Proxy(storage, {
  get(target, prop) { const value = target[prop]; return typeof value === "function" ? value.bind(target) : value; },
  ownKeys(target) { return Array.from({ length: target.length }, (_, i) => target.key(i)); },
  getOwnPropertyDescriptor(target, prop) { return target.getItem(prop) === null ? undefined : { enumerable: true, configurable: true, value: target.getItem(prop) }; },
});
globalThis.sessionStorage = proxy;

const cache = await import("./swr-cache.ts");
const { isAdoptable, setOwner, getOwner, readEntry, writeEntry, mutateEntry, markStale, clearAll, revalidate, getMeta, isInflight, FetchError, resetForTests } = cache;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// 1. Sin dueño no se lee ni se escribe nada.
writeEntry("A|dashboard|30", { n: 1 });
assert.equal(readEntry("A|dashboard|30"), undefined, "sin dueño no hay lectura");
await revalidate("A|dashboard|30", async () => ({ n: 1 }));
assert.equal(readEntry("A|dashboard|30"), undefined, "sin dueño revalidate no guarda");

// 2. Con dueño: guarda, lee, y una clave de otro negocio es otra entrada.
setOwner("u1");
writeEntry("A|dashboard|30", { n: 1 });
assert.deepEqual(readEntry("A|dashboard|30").data, { n: 1 });
assert.equal(readEntry("B|dashboard|30"), undefined, "otro negocio = otra clave");
assert.equal(readEntry("A|dashboard|7"), undefined, "otro rango = otra clave");

// 3. Aislamiento por usuario: otro dueño vacía memoria y sessionStorage.
setOwner("u2");
assert.equal(readEntry("A|dashboard|30"), undefined, "otro usuario no ve lo del anterior");
assert.equal(proxy.getItem("leadta:swr:u1|A|dashboard|30"), null, "el storage del anterior se borra");
writeEntry("A|dashboard|30", { n: 2 });
setOwner(null);
assert.equal(readEntry("A|dashboard|30"), undefined, "sin sesión no se lee");
assert.equal(proxy.getItem("leadta:swr:u2|A|dashboard|30"), null, "cerrar sesión borra el storage");

// 4. Recarga de la pestaña: mismo dueño recupera datos del storage, como viejos (at = 0).
setOwner("u3");
writeEntry("A|leads|all||1", { items: [1] });
resetForTests(); // simula recarga: memoria vacía, sessionStorage intacto
setOwner("u3");
const reloaded = readEntry("A|leads|all||1");
assert.deepEqual(reloaded.data, { items: [1] });
assert.equal(reloaded.at, 0, "lo hidratado se revalida siempre");
assert.equal(readEntry("A|leads|all||1"), reloaded, "snapshot estable (misma referencia)");
// Recarga con OTRO usuario: no recupera nada.
resetForTests();
setOwner("u4");
assert.equal(readEntry("A|leads|all||1"), undefined, "otro usuario tras recargar no hereda datos");

// 5. markStale: el dato sigue visible pero viejo; match acota qué claves.
writeEntry("A|dashboard|30", { n: 1 });
writeEntry("A|report|", { r: 1 });
markStale((key) => key.includes("|dashboard|"));
assert.equal(readEntry("A|dashboard|30").at, 0);
assert.deepEqual(readEntry("A|dashboard|30").data, { n: 1 }, "sigue visible");
assert.ok(readEntry("A|report|").at > 0, "lo que no coincide queda fresco");
markStale();
assert.equal(readEntry("A|report|").at, 0, "sin match = todo");

// 6. mutateEntry conserva la antigüedad.
writeEntry("A|leads|x", { items: [1, 2] }, 1234);
mutateEntry("A|leads|x", (data) => ({ items: data.items.filter((n) => n !== 1) }));
assert.deepEqual(readEntry("A|leads|x"), { data: { items: [2] }, at: 1234 });
mutateEntry("A|nada", (data) => data); // sin entrada: no hace nada
assert.equal(readEntry("A|nada"), undefined);

// 7. revalidate: dedupe de peticiones en vuelo, guarda y limpia error previo.
let calls = 0;
const slow = async () => { calls += 1; await tick(); return { v: calls }; };
const first = revalidate("A|dashboard|90", slow);
assert.equal(isInflight("A|dashboard|90"), true);
assert.equal(getMeta("A|dashboard|90").validating, true);
const second = revalidate("A|dashboard|90", slow);
assert.equal(first, second, "misma promesa: una sola petición por clave");
await first;
assert.equal(calls, 1);
assert.deepEqual(readEntry("A|dashboard|90").data, { v: 1 });
assert.equal(getMeta("A|dashboard|90").validating, false);

// 8. Un fallo no borra el dato viejo y deja el error en meta; el siguiente éxito lo limpia.
await revalidate("A|dashboard|90", async () => { throw new FetchError("caído", 502); });
assert.deepEqual(getMeta("A|dashboard|90").error, { message: "caído", status: 502 });
assert.deepEqual(readEntry("A|dashboard|90").data, { v: 1 }, "dato viejo intacto tras el fallo");
await revalidate("A|dashboard|90", async () => ({ v: 9 }));
assert.equal(getMeta("A|dashboard|90").error, null);

// 9. keysFor: la respuesta se guarda donde dice (negocio real distinto del pedido).
await revalidate("|report|", async () => ({ businessId: "B", r: 2 }), (data) => [`${data.businessId}|report|`]);
assert.equal(readEntry("|report|"), undefined);
assert.deepEqual(readEntry("B|report|").data, { businessId: "B", r: 2 });

// 10. Mutación durante una petición en vuelo: el resultado se guarda pero ya como viejo (se vuelve a pedir).
const late = revalidate("A|dashboard|7", async () => { await tick(); return { v: "old" }; });
markStale();
await late;
assert.deepEqual(readEntry("A|dashboard|7").data, { v: "old" });
assert.equal(readEntry("A|dashboard|7").at, 0, "respuesta anterior a la mutación queda vieja");

// 11. Logout/login (clearAll) durante una petición en vuelo: la respuesta se descarta.
const inFlight = revalidate("A|dashboard|30", async () => { await tick(); return { v: "otro-usuario" }; });
clearAll();
await inFlight;
assert.equal(readEntry("A|dashboard|30"), undefined, "nada sobrevive a clearAll");
assert.equal(getOwner(), null, "clearAll deja el dueño sin confirmar hasta la próxima sesión");
assert.equal(proxy.getItem("leadta:swr:u4|A|dashboard|90"), null, "clearAll borra el storage");
assert.equal(proxy.getItem("leadta:swr:owner"), null, "clearAll borra también el dueño guardado");
setOwner("u4");

// 12. Cambio de dueño con una petición en vuelo: la respuesta del usuario anterior no entra al nuevo.
const crossing = revalidate("A|dashboard|30", async () => { await tick(); return { v: "u4-data" }; });
setOwner("u5");
await crossing;
assert.equal(readEntry("A|dashboard|30"), undefined, "respuesta de u4 no aparece para u5");

// 13. Petición que sale antes de conocer al dueño (en paralelo con /api/auth/me): se guarda cuando la sesión lo confirma.
setOwner(null);
const early = revalidate("A|dashboard|30", async () => ({ v: "temprano" }), undefined, async () => { setOwner("u6"); return "u6"; });
assert.equal(isInflight("A|dashboard|30"), true, "sale sin esperar al dueño");
await early;
assert.deepEqual(readEntry("A|dashboard|30").data, { v: "temprano" }, "queda guardada para el dueño confirmado");
// Sesión cerrada (sin dueño): el resultado no se guarda.
setOwner(null);
await revalidate("A|dashboard|7", async () => ({ v: "x" }), undefined, async () => null);
setOwner("u6");
assert.equal(readEntry("A|dashboard|7"), undefined, "sin dueño confirmado no se guarda nada");

// 14. Una petición en vuelo solo se puede reutilizar si ninguna invalidación ocurrió después de su salida.
const reusable = revalidate("|dashboard|30", async () => { await tick(); return { v: 1 }; });
assert.equal(isAdoptable("|dashboard|30"), true);
markStale();
assert.equal(isAdoptable("|dashboard|30"), false, "el cambio de negocio invalida la petición en vuelo");
await reusable;
assert.equal(isAdoptable("|dashboard|30"), false, "ya terminó");

// 15. Tope en memoria: al pasarlo se descarta lo menos usado (búsquedas/páginas distintas no crecen sin límite).
resetForTests();
globalThis.sessionStorage = undefined;
setOwner("u9");
for (let i = 0; i < 130; i++) writeEntry(`A|leads|q${i}`, { i });
assert.equal(readEntry("A|leads|q0"), undefined, "lo más viejo se descartó");
assert.deepEqual(readEntry("A|leads|q129").data, { i: 129 });
console.log("swr-cache selfcheck ok");
