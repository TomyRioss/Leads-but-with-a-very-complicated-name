// Run: node --experimental-strip-types lib/server/meta-capi.selfcheck.mjs
// Meta Conversions API Purchase: gating, payload (hashing, custom_data), request URL/timeouts, error handling and checkout context capture. fetch is stubbed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { buildPurchasePayload, isMetaCapiEnabled, META_GRAPH_VERSION, metaContextFromRequest, sendMetaPurchase } from "./meta-capi.ts";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const event = {
  eventId: "sub_abc123", value: 75000, currency: "ARS", planId: "growth", planName: "Growth",
  email: "  Ana.Perez@Example.COM ", phone: "+54 9 11 5555-1234", fbp: "fb.1.1.2", fbc: "fb.1.1.IwAR", ip: "203.0.113.9", ua: "Mozilla/5.0",
  eventSourceUrl: "https://leadta.app/leadtita", eventTime: 1_800_000_000,
};
const reset = () => { for (const key of ["META_CAPI_ENABLED", "META_CAPI_ACCESS_TOKEN", "META_PIXEL_ID", "META_TEST_EVENT_CODE"]) delete process.env[key]; };
const realFetch = globalThis.fetch;
const errors = [];
const infos = [];
console.error = (...args) => errors.push(args.join(" "));
console.info = (...args) => infos.push(args.join(" "));
const parse = (line) => JSON.parse(line.replace("[meta-capi] ", ""));

// 1. Payload: hashed email (trim + lowercase) and phone (digits only), raw network fields, custom_data, no test code by default.
reset();
const body = buildPurchasePayload(event);
assert.equal(body.test_event_code, undefined);
const [item] = body.data;
assert.equal(item.event_name, "Purchase");
assert.equal(item.event_id, "sub_abc123");
assert.equal(item.event_time, 1_800_000_000);
assert.equal(item.action_source, "website");
assert.equal(item.event_source_url, "https://leadta.app/leadtita");
assert.deepEqual(item.user_data, { em: [sha("ana.perez@example.com")], ph: [sha("5491155551234")], client_ip_address: "203.0.113.9", client_user_agent: "Mozilla/5.0", fbp: "fb.1.1.2", fbc: "fb.1.1.IwAR" });
assert.deepEqual(item.custom_data, { value: 75000, currency: "ARS", content_name: "Growth", content_ids: ["growth"], content_type: "product", num_items: 1 });
assert.equal(buildPurchasePayload(event, "TEST123").test_event_code, "TEST123");
// Missing optional data is omitted, not sent empty.
assert.deepEqual(buildPurchasePayload({ ...event, phone: undefined, fbp: "", fbc: "", ip: "", ua: "", email: "a@b.co" }).data[0].user_data, { em: [sha("a@b.co")] });

// 2. Gating: needs META_CAPI_ENABLED=1 AND a token. Off -> no fetch at all.
let calls = [];
globalThis.fetch = async (...args) => { calls.push(args); return new Response("{}", { status: 200 }); };
assert.equal(isMetaCapiEnabled(), false);
assert.equal(await sendMetaPurchase(event), false);
process.env.META_CAPI_ENABLED = "1";
assert.equal(isMetaCapiEnabled(), false); // no token
assert.equal(await sendMetaPurchase(event), false);
delete process.env.META_CAPI_ENABLED;
process.env.META_CAPI_ACCESS_TOKEN = "tok";
assert.equal(await sendMetaPurchase(event), false); // token without the flag
process.env.META_CAPI_ENABLED = "true";
assert.equal(await sendMetaPurchase(event), false); // only "1" enables
assert.equal(calls.length, 0);
// Disabled gating is logged with the reason (booleans only).
assert.equal(infos.length, 4);
assert.ok(infos.every((line) => line.startsWith("[meta-capi] ")));
assert.deepEqual(parse(infos[1]), { step: "send_skipped", reason: "disabled", flagSet: true, tokenSet: false, eventId: "sub_abc123" });
infos.length = 0;

// 3. Enabled: POST to graph.facebook.com/<version>/<pixel>/events with the token, JSON body and a timeout signal.
process.env.META_CAPI_ENABLED = "1";
process.env.META_CAPI_ACCESS_TOKEN = "tok en/1";
globalThis.fetch = async (...args) => { calls.push(args); return new Response('{"events_received":1,"messages":[],"fbtrace_id":"AbCdEf123"}', { status: 200 }); };
assert.equal(await sendMetaPurchase(event), true);
assert.equal(calls.length, 1);
// Success log: start + ok, with Meta's events_received/messages/fbtrace_id, status, duration, pixel, version and user_data presence.
assert.equal(infos.length, 2);
const start = parse(infos[0]);
const ok = parse(infos[1]);
assert.equal(start.step, "send_start");
assert.equal(ok.step, "send_ok");
assert.equal(ok.events_received, 1);
assert.deepEqual(ok.messages, []);
assert.equal(ok.fbtrace_id, "AbCdEf123");
assert.equal(ok.status, 200);
assert.equal(typeof ok.durationMs, "number");
assert.equal(ok.pixelId, "2888043774911379");
assert.equal(ok.graphVersion, META_GRAPH_VERSION);
assert.equal(ok.hasTestEventCode, false);
assert.equal(ok.eventId, "sub_abc123");
assert.deepEqual(ok.userData, { em: true, ph: true, fbp: true, fbc: true, ip: true, ua: true });
assert.equal(ok.value, 75000);
assert.equal(ok.currency, "ARS");
const [url, init] = calls[0];
assert.equal(url, `https://graph.facebook.com/${META_GRAPH_VERSION}/2888043774911379/events?access_token=tok%20en%2F1`);
assert.equal(init.method, "POST");
assert.equal(init.headers["content-type"], "application/json");
assert.ok(init.signal instanceof AbortSignal);
assert.deepEqual(JSON.parse(init.body), JSON.parse(JSON.stringify(buildPurchasePayload(event))));

// 4. Pixel ID and test event code come from env when set.
calls = [];
process.env.META_PIXEL_ID = "999";
process.env.META_TEST_EVENT_CODE = "TEST777";
await sendMetaPurchase(event);
assert.ok(calls[0][0].includes("/999/events"));
assert.equal(JSON.parse(calls[0][1].body).test_event_code, "TEST777");

// 5. Never throws: Meta error status, network failure and timeout are logged and return false.
globalThis.fetch = async () => new Response('{"error":{"message":"bad tok en/1","type":"OAuthException","code":190,"error_subcode":460,"fbtrace_id":"TRACE9"}}', { status: 400 });
assert.equal(await sendMetaPurchase(event), false);
const rejected = parse(errors[0]);
assert.equal(rejected.step, "send_rejected");
assert.equal(rejected.status, 400);
assert.equal(rejected.testEventCode, "TEST777");
assert.equal(rejected.hasTestEventCode, true);
const metaError = JSON.parse(rejected.metaError);
assert.deepEqual(metaError, { message: "bad [redacted]", type: "OAuthException", code: 190, error_subcode: 460, fbtrace_id: "TRACE9" });
// A huge Meta error body is truncated to 1000 chars (+ ellipsis).
globalThis.fetch = async () => new Response("x".repeat(5000), { status: 502 });
assert.equal(await sendMetaPurchase(event), false);
assert.ok(parse(errors[1]).metaError.length <= 1003);
errors.length = 1;
globalThis.fetch = async () => { throw new TypeError("network down"); };
assert.equal(await sendMetaPurchase(event), false);
globalThis.fetch = async () => { throw new DOMException("timed out", "TimeoutError"); };
assert.equal(await sendMetaPurchase(event), false);
assert.equal(errors.length, 3);
assert.ok(!errors.join("\n").includes("tok en"), "the access token is never logged");

// 6. Checkout context: cookies, first x-forwarded-for hop, user agent, truncated to 512, control characters removed.
const request = new Request("https://leadta.app/api/subscriptions", { method: "POST", headers: { cookie: "a=1; _fbp=fb.1.2.3; _fbc=fb.1.2.fbclid; b=2", "x-forwarded-for": "198.51.100.7, 10.0.0.1", "user-agent": "UA/1" } });
assert.deepEqual(metaContextFromRequest(request), { fbp: "fb.1.2.3", fbc: "fb.1.2.fbclid", ip: "198.51.100.7", ua: "UA/1" });
assert.deepEqual(metaContextFromRequest(new Request("https://leadta.app/", { headers: { "x-real-ip": "192.0.2.1" } })), { fbp: "", fbc: "", ip: "192.0.2.1", ua: "" });
assert.equal(metaContextFromRequest(new Request("https://leadta.app/", { headers: { "user-agent": "x".repeat(2000) } })).ua.length, 512);
assert.equal(metaContextFromRequest(new Request("https://leadta.app/", { headers: { cookie: "_fbp=fb.1.\t2.3" } })).fbp, "fb.1.\t2.3".replace(/[\u0000-\u001f]/g, ""));

globalThis.fetch = realFetch;
reset();
console.log("meta-capi selfcheck ok");
