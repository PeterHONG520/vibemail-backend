import request from 'supertest';
import handler from '../api/cron/renew-watch';
import { renewExpiringWatches } from '../src/cron/renewWatch';

describe('watch 续期调度', () => {
  test('只查询当前时间之后 24 小时内到期的用户并逐个续订', async () => {
    const now = Date.parse('2026-12-26T06:00:00.000Z');
    const expiringWatches = jest.fn(async () => ['user-a', 'user-b']);
    const renew = jest.fn(async () => undefined);

    const result = await renewExpiringWatches({ expiringWatches }, renew, now);

    expect(expiringWatches).toHaveBeenCalledWith('2026-12-27T06:00:00.000Z');
    expect(renew.mock.calls).toEqual([['user-a'], ['user-b']]);
    expect(result).toEqual({ checked: 2, renewed: 2, failed: 0, storageFailures: 0 });
  });

  test('单用户续订失败后继续处理其余用户并报告失败数', async () => {
    const renew = jest.fn(async (id: string) => {
      if (id === 'user-a') throw Error('upstream detail must not escape');
    });

    const result = await renewExpiringWatches({
      expiringWatches: async () => ['user-a', 'user-b'],
    }, renew, 0);

    expect(renew).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ checked: 2, renewed: 1, failed: 1, storageFailures: 0 });
  });

  test('Vercel Cron 路由拒绝缺失或不匹配的独立密钥', async () => {
    process.env.CRON_SECRET = 'a-test-cron-secret-that-is-not-production';

    const missing = await request(handler).get('/api/cron/renew-watch');
    const invalid = await request(handler).get('/api/cron/renew-watch')
      .set('Authorization', 'Bearer wrong-secret');

    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('INVALID_TOKEN');
    expect(invalid.status).toBe(401);
    expect(invalid.body.error.code).toBe('INVALID_TOKEN');
  });
});
