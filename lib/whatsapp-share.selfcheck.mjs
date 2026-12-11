import assert from "node:assert/strict";
import { canReadShared, canTakeControl, isTakeover, managerInboxClause, normalizeShare, visibleToManagerClause, parseSellerFilter } from "./whatsapp-share.ts";

const quote = (value) => JSON.stringify(value);
assert.equal(normalizeShare(undefined), "none");
assert.equal(normalizeShare("x"), "none");
assert.equal(normalizeShare("manage"), "manage");
for (const role of ["owner", "admin"]) {
  assert.equal(canReadShared(role, "none"), false);
  assert.equal(canReadShared(role, "chats"), true);
  assert.equal(canTakeControl(role, "chats"), false);
  assert.equal(canTakeControl(role, "manage"), true);
}
for (const level of ["none", "chats", "manage"]) {
  assert.equal(canReadShared("seller", level), false);
  assert.equal(canTakeControl("seller", level), false);
  assert.equal(canReadShared(null, level), false);
}
assert.equal(parseSellerFilter(null), "all");
assert.equal(parseSellerFilter("abc123"), "abc123");
assert.equal(parseSellerFilter('a" || 1=1'), null);
// Solo se oculta el WhatsApp personal de quien no compartió: el correo/Gmail personal y la cuenta del negocio siempre pasan.
assert.equal(managerInboxClause([], "all", quote), '(account != "own" || channel != "whatsapp")');
assert.equal(managerInboxClause(["s1", "s2"], "all", quote), '(account != "own" || channel != "whatsapp" || sender = "s1" || sender = "s2")');
assert.equal(visibleToManagerClause(["s1", 'x" || 1=1'], quote), '(account != "own" || channel != "whatsapp" || sender = "s1")');
assert.equal(managerInboxClause(["s1"], "s1", quote), '(account = "own" && sender = "s1")');
// Vendedor que no compartió: el filtro nunca lo deja pasar.
assert.equal(managerInboxClause(["s1"], "s9", quote), '(account = "own" && sender = "")');
assert.equal(isTakeover("", "s1"), false);
assert.equal(isTakeover("s1", "s1"), false);
assert.equal(isTakeover("o1", "s1"), true);
console.log("whatsapp-share selfcheck ok");
