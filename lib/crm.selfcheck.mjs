// Run: node --experimental-strip-types lib/crm.selfcheck.mjs
import assert from "node:assert/strict";
import { can } from "./teams.ts";
import { canUnifyCrm, crmColumnClause, crmMineClause, defaultCrmColumns, isCrmColumnId, parseCrmColumns, readCrmColumns, isCrmStage, parseCrmFields, parseCrmListName, parseCrmMoveIds, parseCrmNote, readCrmFields, stageToStatus } from "./crm.ts";

assert.equal(stageToStatus("not_contacted"), "");
assert.equal(stageToStatus("won"), "won");
assert.ok(isCrmStage("meeting") && !isCrmStage("negotiation") && !isCrmStage(undefined));

assert.ok(canUnifyCrm("owner") && canUnifyCrm("admin") && !canUnifyCrm("seller") && !canUnifyCrm(null));

const base = { userId: "owner0000000001", businessId: "biz0000000000aa" };
assert.equal(crmMineClause({ ...base, actorId: base.userId, role: "owner" }), `(batch.created_by = "owner0000000001" || batch.created_by = "")`);
assert.equal(crmMineClause({ ...base, actorId: "adm00000000001", role: "admin" }), `batch.created_by = "adm00000000001"`);
assert.equal(crmMineClause({ ...base, actorId: "sel00000000001", role: "seller" }), "");
assert.equal(crmMineClause(base), `(batch.created_by = "owner0000000001" || batch.created_by = "")`);

assert.equal(parseCrmListName("  Clientes   VIP "), "Clientes VIP");
assert.equal(parseCrmListName(""), null);
assert.equal(parseCrmListName("General"), null);
assert.equal(parseCrmListName("x".repeat(41)), null);
assert.equal(parseCrmListName(5), null);

assert.deepEqual(parseCrmMoveIds(["abc", "abc", "def1"]), ["abc", "def1"]);
assert.equal(parseCrmMoveIds([]), null);
assert.equal(parseCrmMoveIds(["a b"]), null);
assert.equal(parseCrmMoveIds([5]), null);
assert.equal(parseCrmMoveIds("abc"), null);
assert.equal(parseCrmMoveIds(Array.from({ length: 101 }, (_, i) => `id${i}`)), null);
assert.equal(parseCrmMoveIds(Array.from({ length: 100 }, (_, i) => `id${i}`))?.length, 100);

assert.equal(parseCrmNote("  hola "), "hola");
assert.equal(parseCrmNote("   "), null);
assert.equal(parseCrmNote("x".repeat(2001)), null);

assert.deepEqual(parseCrmFields([{ label: " Cargo ", value: " Dueño " }]), [{ label: "Cargo", value: "Dueño" }]);
assert.equal(parseCrmFields([{ label: "A", value: "1" }, { label: "a", value: "2" }]), null);
assert.equal(parseCrmFields([{ label: "", value: "1" }]), null);
assert.equal(parseCrmFields("x"), null);
assert.equal(parseCrmFields(Array.from({ length: 13 }, (_, i) => ({ label: `L${i}`, value: "" }))), null);
assert.deepEqual(readCrmFields([{ label: "A", value: "1" }, { nope: true }]), [{ label: "A", value: "1" }]);
assert.deepEqual(readCrmFields(null), []);
for (const role of ["owner", "admin", "seller"]) assert.equal(canUnifyCrm(role), can(role, "leads_all"));
// Columnas por tablero (crm_lists.stages).
const defaults = defaultCrmColumns();
assert.deepEqual(defaults.map((c) => c.status), ["contacted", "replied", "meeting", "won"]);
assert.ok(defaults.every((c) => c.id === c.status && c.label === ""));
assert.deepEqual(readCrmColumns(defaults), defaults);
for (const bad of [null, undefined, "", [], {}, [{ id: "a b", label: "" }], [{ id: "x", label: "", status: "lost" }], [{ id: "x", label: "" }, { id: "x", label: "" }], Array.from({ length: 13 }, (_, i) => ({ id: `c${i}`, label: "x" }))]) assert.equal(readCrmColumns(bad), null);
assert.ok(isCrmColumnId("c1a2b3") && isCrmColumnId("won") && !isCrmColumnId("a-b") && !isCrmColumnId("") && !isCrmColumnId("x".repeat(33)) && !isCrmColumnId(5));

let counter = 0;
const newId = () => `cnew${++counter}`;
const withNew = parseCrmColumns([...defaults, { label: "  Demo   agendada " }], defaults, newId);
assert.deepEqual(withNew?.at(-1), { id: "cnew1", label: "Demo agendada" });
assert.equal(withNew?.length, 5);
// Reordenar conserva ids y status; renombrar una por defecto guarda la etiqueta; vacía = nombre por defecto.
assert.deepEqual(parseCrmColumns([defaults[3], { ...defaults[0], label: "Primer contacto" }, defaults[1], defaults[2]], defaults, newId)?.map((c) => [c.id, c.label]), [["won", ""], ["contacted", "Primer contacto"], ["replied", ""], ["meeting", ""]]);
// Quitar columnas (la validación no mira contactos: eso lo hace el servidor con 409).
assert.equal(parseCrmColumns([defaults[0]], defaults, newId)?.length, 1);
assert.equal(parseCrmColumns([], defaults, newId), null);
// No se remapea el status de una existente ni se inventan ids ni status en columnas nuevas ni se repite una.
assert.equal(parseCrmColumns([{ ...defaults[0], status: "won" }], defaults, newId), null);
assert.equal(parseCrmColumns([{ id: "zzz", label: "x" }], defaults, newId), null);
assert.equal(parseCrmColumns([{ label: "x", status: "won" }], defaults, newId), null);
assert.equal(parseCrmColumns([defaults[0], defaults[0]], defaults, newId), null);
// Etiqueta: propia 1-40, la de status puede ir vacía; no string o >40 inválidos; máx 12 columnas.
assert.equal(parseCrmColumns([...defaults, { label: "" }], defaults, newId), null);
assert.equal(parseCrmColumns([...defaults, { label: "x".repeat(41) }], defaults, newId), null);
assert.equal(parseCrmColumns([...defaults, { label: "x".repeat(40) }], defaults, newId)?.length, 5);
assert.equal(parseCrmColumns([{ ...defaults[0], label: 5 }], defaults, newId), null);
assert.equal(parseCrmColumns([...defaults, ...Array.from({ length: 8 }, (_, i) => ({ label: `n${i}` }))], defaults, newId)?.length, 12);
assert.equal(parseCrmColumns([...defaults, ...Array.from({ length: 9 }, (_, i) => ({ label: `n${i}` }))], defaults, newId), null);
// Una columna propia existente no puede quedar sin nombre.
const custom = [...defaults, { id: "cabc", label: "Demo" }];
assert.equal(parseCrmColumns([...defaults, { id: "cabc", label: "" }], custom, newId), null);
assert.deepEqual(parseCrmColumns([...defaults, { id: "cabc", label: "Demo 2" }], custom, newId)?.at(-1), { id: "cabc", label: "Demo 2" });
assert.deepEqual(readCrmColumns(custom)?.at(-1), { id: "cabc", label: "Demo" });

// Filtro de cada columna: solo status = igual que antes (con "Nuevo" agrupado en la primera, "Perdido" oculto); con propias, las de status excluyen a los movidos a una propia.
assert.equal(crmColumnClause(defaults, "nope"), null);
assert.equal(crmColumnClause(defaults, "replied"), `contact_status = "replied"`);
assert.equal(crmColumnClause(defaults, "contacted"), `(contact_status = "contacted" || (contact_status != "lost" && contact_status != "contacted" && contact_status != "replied" && contact_status != "meeting" && contact_status != "won"))`);
assert.equal(crmColumnClause(custom, "cabc"), `crm_column = "cabc"`);
assert.equal(crmColumnClause(custom, "won"), `(contact_status = "won" && crm_column = "")`);
assert.match(crmColumnClause(custom, "contacted"), /^\(\(contact_status = "contacted" && crm_column = ""\) \|\| \(crm_column = "" && contact_status != "lost"/);
// Si la primera es propia, agrupa a los huérfanos ella.
const customFirst = [{ id: "cabc", label: "Demo" }, ...defaults];
assert.match(crmColumnClause(customFirst, "cabc"), /^\(crm_column = "cabc" \|\| \(crm_column = "" && contact_status != "lost"/);
// Quitar una columna con status: sus contactos pasan a "huérfanos" (primera columna).
assert.match(crmColumnClause(defaults.slice(1), "replied"), /contact_status != "contacted"|contact_status != "replied"/);
console.log("crm selfcheck ok");
