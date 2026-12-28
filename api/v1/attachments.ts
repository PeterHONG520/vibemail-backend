import { endpoint } from '../../src/http/core';
import { upload, remove } from '../../src/http/attachments';

export default endpoint({ POST: upload, DELETE: remove }, true, true);
