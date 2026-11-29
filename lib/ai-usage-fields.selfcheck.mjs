import assert from "node:assert/strict";
import { aiUsageFields } from "./ai-usage-fields.ts";

const details = aiUsageFields({ server_tool_use_details: { web_search_requests: 3, web_fetch_requests: 1 } });
const legacy = aiUsageFields({ server_tool_use: { web_search_requests: 3, web_fetch_requests: 1 } });
assert.equal(details.web_search_requests, 3);
assert.equal(legacy.web_search_requests, 3);
assert.equal(legacy.web_fetch_requests, 1);
assert.deepEqual(details, legacy);

// Both present with the same data: not summed.
const both = aiUsageFields({ server_tool_use_details: { web_search_requests: 3, web_fetch_requests: 1 }, server_tool_use: { web_search_requests: 3, web_fetch_requests: 1 } });
assert.equal(both.web_search_requests, 3);
assert.equal(both.web_fetch_requests, 1);

// Details win per counter; a missing counter falls back to the other field.
const mixed = aiUsageFields({ server_tool_use_details: { web_search_requests: 2 }, server_tool_use: { web_search_requests: 9, web_fetch_requests: 4 } });
assert.equal(mixed.web_search_requests, 2);
assert.equal(mixed.web_fetch_requests, 4);

// Missing or malformed -> 0.
const empty = aiUsageFields(undefined);
assert.equal(empty.web_search_requests, 0);
assert.equal(aiUsageFields({ server_tool_use: { web_search_requests: -1 } }).web_search_requests, 0);
assert.equal(aiUsageFields({ prompt_tokens: 10, cost: 0.5 }).prompt_tokens, 10);
console.log("ai-usage-fields selfcheck ok");
