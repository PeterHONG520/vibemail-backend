import { endpoint } from '../../../src/http/core';
import { send } from '../../../src/http/messages';

export default endpoint({ POST: send }, true);
