import { endpoint } from '../../../src/http/core';
import { list } from '../../../src/http/messages';

export default endpoint({ GET: list }, true);
