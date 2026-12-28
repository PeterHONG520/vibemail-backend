import { endpoint } from '../../../src/http/core';
import { thread } from '../../../src/http/thread';

export default endpoint({ GET: thread }, true);
