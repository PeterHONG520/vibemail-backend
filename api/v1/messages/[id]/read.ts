import { endpoint } from '../../../../src/http/core';
import { read } from '../../../../src/http/messages';

export default endpoint({ PATCH: read }, true);
