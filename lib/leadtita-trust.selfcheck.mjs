// Run: node --experimental-strip-types lib/leadtita-trust.selfcheck.mjs
import assert from "node:assert/strict";
import { ALWAYS_REVIEW, cardRunsAutomatically, createTaint, isMcpResultMessage, isUntrustedSourceTool, MCP_CHAIN_LIMIT, MCP_RESULT_FOOTER, mcpChainDepth, SKIP_MAX_CREDITS, SKIP_NEEDS_CONFIRMATION, skipNeedsCard, splitMcpResult } from "./leadtita-trust.ts";

// SKIP_NEEDS_CONFIRMATION covers sends, deletions, hides, imports, profile writes and top-ups.
for (const kind of ["send_email", "send_email_batch", "send_whatsapp_batch", "delete_contact", "delete_message_model", "delete_leads", "unsave_saved_leads", "filter_batch", "update_commercial_profile", "import_leads", "import_contacts", "topup_batch"]) assert.ok(SKIP_NEEDS_CONFIRMATION.has(kind), kind);
for (const kind of ["record_contact", "update_status", "add_note", "update_lead", "search_businesses", "add_lead", "analyze_pains"]) assert.ok(!SKIP_NEEDS_CONFIRMATION.has(kind), kind);

// Credits: 30% of the balance and the absolute cap.
assert.equal(skipNeedsCard("search_businesses", 30, 100), false);
assert.equal(skipNeedsCard("search_businesses", 31, 100), true);
assert.equal(skipNeedsCard("search_businesses", SKIP_MAX_CREDITS, 10_000), false);
assert.equal(skipNeedsCard("search_businesses", SKIP_MAX_CREDITS + 1, 10_000), true);
assert.equal(skipNeedsCard("search_businesses", Number.NaN, 100), false);

// Client rule: ask never auto-runs; skip runs the safe kinds; danger runs all but batch sends; autoAllowed:false beats every mode.
assert.equal(cardRunsAutomatically("ask", "update_status"), false);
assert.equal(cardRunsAutomatically("skip", "update_status"), true);
assert.equal(cardRunsAutomatically("skip", "delete_contact"), false);
assert.equal(cardRunsAutomatically("skip", "search_businesses", { credits: 40, balance: 100 }), false);
assert.equal(cardRunsAutomatically("skip", "search_businesses", { credits: 20, balance: 100 }), true);
assert.equal(cardRunsAutomatically("danger", "delete_contact"), true);
for (const kind of ALWAYS_REVIEW) assert.equal(cardRunsAutomatically("danger", kind), false);
for (const permission of ["skip", "danger"]) assert.equal(cardRunsAutomatically(permission, "update_status", { autoAllowed: false }), false);

// Hidden MCP results and the follow-up chain.
const result = `[Resultado de Demo.send_notice]\nline one\nline two${MCP_RESULT_FOOTER}`;
const user = (content, extra = {}) => ({ role: "user", content, ...extra });
const assistant = { role: "assistant", content: "..." };
assert.ok(isMcpResultMessage(user(result)));
assert.ok(isMcpResultMessage(user("anything", { hidden: true })));
assert.ok(!isMcpResultMessage(user("hola")));
assert.ok(!isMcpResultMessage({ role: "assistant", content: result }));
assert.deepEqual(splitMcpResult(result), { header: "[Resultado de Demo.send_notice]", body: "line one\nline two", footer: MCP_RESULT_FOOTER.trim() });
assert.equal(mcpChainDepth([user("hi")]), 0);
assert.equal(mcpChainDepth([user("hi"), assistant, user(result)]), 1);
assert.equal(mcpChainDepth([user("hi"), assistant, user(result), assistant, user(result, { hidden: true }), assistant, user(result)]), 3);
assert.equal(mcpChainDepth([user("hi"), assistant, user(result), assistant, user("typed again")]), 0);
assert.equal(MCP_CHAIN_LIMIT, 3);

// Taint: only reader tools of third-party text taint; MCP calls themselves do not (their results arrive as hidden messages).
for (const tool of ["web_search", "read_external_link", "lead_brief", "list_saved_leads", "read_attachment", "read_google_file", "analyze_batch_pains"]) assert.ok(isUntrustedSourceTool(tool), tool);
for (const tool of ["search_leads", "list_batches", "propose_update_status", "mcp_abc_send_notice_1234"]) assert.ok(!isUntrustedSourceTool(tool), tool);
const taint = createTaint();
assert.equal(taint.tainted, false);
assert.equal(taint.markTool("list_batches"), false);
assert.equal(taint.markTool("web_search"), true);
assert.equal(taint.tainted, true);
assert.equal(taint.markTool("web_search"), false, "only the first tainting call reports");
assert.equal(createTaint(true).tainted, true);

console.log("leadtita trust selfcheck ok");
