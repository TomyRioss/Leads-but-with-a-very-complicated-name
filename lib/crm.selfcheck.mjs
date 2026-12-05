// Run: node --experimental-strip-types lib/crm.selfcheck.mjs
import assert from "node:assert/strict";
import { can } from "./teams.ts";
import { canUnifyCrm, crmMineClause, isCrmStage, parseCrmFields, parseCrmListName, parseCrmMoveIds, parseCrmNote, readCrmFields, stageToStatus } from "./crm.ts";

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
console.log("crm selfcheck ok");
