import request from 'supertest';
import { endpoint } from '../src/http/core';

// 独立于生产映射，逐个验证 HTTP 序列化。回调消费 state 后的特例由路由测试覆盖。
const groups: [number, string][] = [
  [400, 'INVALID_REQUEST INVALID_STATE INVALID_GRANT INVALID_CURSOR INVALID_RECIPIENT INVALID_IDEMPOTENCY_KEY INVALID_EXCHANGE_CODE INVALID_NOTIFICATION'],
  [401, 'AUTH_REQUIRED INVALID_TOKEN TOKEN_EXPIRED INVALID_IDENTITY INVALID_PUSH_TOKEN'],
  [403, 'GMAIL_REAUTH_REQUIRED GMAIL_FORBIDDEN ACCESS_DENIED INSUFFICIENT_SCOPE REFRESH_TOKEN_REQUIRED FLOW_MISMATCH UNTRUSTED_PUSH_SOURCE'],
  [404, 'THREAD_NOT_FOUND MESSAGE_NOT_FOUND'],
  [405, 'METHOD_NOT_ALLOWED'],
  [409, 'IDEMPOTENCY_CONFLICT SEND_IN_PROGRESS'],
  [413, 'PAYLOAD_TOO_LARGE'],
  [415, 'UNSUPPORTED_MEDIA_TYPE'],
  [422, 'THREAD_MISMATCH MESSAGE_REJECTED'],
  [429, 'RATE_LIMITED GMAIL_RATE_LIMITED'],
  [500, 'INTERNAL_ERROR TOKEN_PROTECTION_FAILED OAUTH_CONFIG_ERROR'],
  [502, 'GMAIL_UNAVAILABLE MODIFY_OUTCOME_UNKNOWN'],
  [503, 'STORAGE_UNAVAILABLE'],
  [504, 'SEND_OUTCOME_UNKNOWN'],
];

for (const [status, codes] of groups) {
  test.each(codes.split(' '))('HTTP 错误响应 %s', async code => {
    const handler = endpoint({ GET: async () => { throw Error(code); } });
    const res = await request(handler).get('/').expect(status).expect('Cache-Control', 'no-store');
    expect(res.headers['x-request-id']).toBeTruthy();
    if (status === 429) expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    expect(res.body.error).toMatchObject({
      code, message: expect.stringMatching(/\S/),
      details: { requestId: res.headers['x-request-id'],
        retryable: [429, 502, 503].includes(status) || code === 'SEND_IN_PROGRESS' },
    });
  });
}
