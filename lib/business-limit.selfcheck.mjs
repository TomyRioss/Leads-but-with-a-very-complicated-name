import assert from "node:assert/strict";
import { businessLimitForPlan, FREE_BUSINESS_LIMIT } from "./plans.ts";

// Sin plan: 1. starter: 3. growth: 5. Plan desconocido (legacy/Custom): sin tope.
assert.equal(FREE_BUSINESS_LIMIT, 1);
assert.equal(businessLimitForPlan(null), 1);
assert.equal(businessLimitForPlan("starter"), 3);
assert.equal(businessLimitForPlan("growth"), 5);
assert.equal(businessLimitForPlan("custom"), Infinity);
assert.equal(businessLimitForPlan(""), Infinity);
console.log("business-limit selfcheck ok");
