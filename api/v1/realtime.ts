import { endpoint } from '../../src/http/core';
import { realtime } from '../../src/http/realtime';

export default endpoint({ GET: realtime }, true);
