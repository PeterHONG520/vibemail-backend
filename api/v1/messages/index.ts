import { endpoint } from '../../../src/http/core';
import { list, send } from '../../../src/http/messages';

export default endpoint({ GET: list, POST: send }, true);
