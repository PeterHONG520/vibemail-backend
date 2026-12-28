import { endpoint } from '../../src/http/core';
import { drafts, saveDraft, deleteDraft } from '../../src/http/drafts';

export default endpoint({ GET: drafts, POST: saveDraft, DELETE: deleteDraft }, true);
