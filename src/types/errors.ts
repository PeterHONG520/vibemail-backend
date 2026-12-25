type ServiceCode = 'INVALID_RECIPIENT' | 'INVALID_IDEMPOTENCY_KEY' | 'INVALID_REQUEST' |
  'THREAD_NOT_FOUND' | 'THREAD_MISMATCH' | 'INVALID_IDENTITY' | 'IDEMPOTENCY_CONFLICT' |
  'SEND_IN_PROGRESS' | 'STORAGE_UNAVAILABLE' | 'MESSAGE_REJECTED' | 'SEND_OUTCOME_UNKNOWN';

export class ServiceError extends Error {
  constructor(readonly code: ServiceCode) { super(code); }
}
