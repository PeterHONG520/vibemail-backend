import { timingSafeEqual } from 'node:crypto';
import { endpoint, fail } from '../../src/http/core';
import { runWatchRenewal } from '../../src/cron/renewWatch';

export default endpoint({
  GET: async ({ req }) => {
    const configured = process.env.CRON_SECRET;
    const supplied = req.headers.authorization;
    if (!configured || Buffer.byteLength(configured) < 32) fail('INTERNAL_ERROR');
    const expected = Buffer.from(`Bearer ${configured}`);
    const actual = Buffer.from(supplied ?? '');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) fail('INVALID_TOKEN');
    return runWatchRenewal();
  },
});
