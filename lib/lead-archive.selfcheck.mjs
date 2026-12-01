// Run: node --experimental-strip-types lib/lead-archive.selfcheck.mjs
import assert from "node:assert/strict";
import { MAX_ARCHIVE_IDS, chunk, parseArchiveIds } from "./lead-archive.ts";

const id = (n) => String(n).padStart(15, "a");
assert.deepEqual(parseArchiveIds([id(1), id(2)]), [id(1), id(2)]);
assert.deepEqual(parseArchiveIds([id(1), id(1)]), [id(1)], "dedupes");
assert.equal(parseArchiveIds([]), null, "empty list");
assert.equal(parseArchiveIds("abc"), null, "not an array");
assert.equal(parseArchiveIds(undefined), null);
assert.equal(parseArchiveIds([id(1), 5]), null, "non-string id");
assert.equal(parseArchiveIds([id(1), "short"]), null, "bad length");
assert.equal(parseArchiveIds([id(1), 'x" || id != "']), null, "filter injection");
assert.equal(parseArchiveIds(Array.from({ length: MAX_ARCHIVE_IDS }, (_, n) => id(n))).length, MAX_ARCHIVE_IDS);
assert.equal(parseArchiveIds(Array.from({ length: MAX_ARCHIVE_IDS + 1 }, (_, n) => id(n))), null, "over the cap");
assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
assert.deepEqual(chunk([], 3), []);
console.log("lead-archive selfcheck ok");
