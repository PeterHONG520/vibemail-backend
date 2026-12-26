import { endpoint } from '../../src/http/core';
import { receive } from '../../src/webhook/gmail';

export default endpoint({
  POST: async ({ req, res, body }) => {
    res.statusCode = await receive('POST', req.headers.authorization ?? '', body);
  },
});
