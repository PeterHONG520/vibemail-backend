import { GmailAuth } from '../providers/gmail/auth';
import { AuthError, Store, usersStore } from '../providers/gmail/store';

const renewalWindowMs = 24 * 60 * 60 * 1000;

export interface WatchRenewalResult {
  checked: number;
  renewed: number;
  failed: number;
  storageFailures: number;
}

export async function renewExpiringWatches(
  store: Pick<Store, 'expiringWatches'>,
  renew: (userId: string) => Promise<unknown>,
  now = Date.now(),
): Promise<WatchRenewalResult> {
  const before = new Date(now + renewalWindowMs).toISOString();
  const users = await store.expiringWatches(before);
  let renewed = 0;
  let failed = 0;
  let storageFailures = 0;

  for (const userId of users) {
    try {
      await renew(userId);
      renewed += 1;
    } catch (error) {
      failed += 1;
      if (error instanceof AuthError && error.code === 'STORAGE_UNAVAILABLE') storageFailures += 1;
    }
  }

  return { checked: users.length, renewed, failed, storageFailures };
}

export async function runWatchRenewal(): Promise<WatchRenewalResult> {
  const store = usersStore();
  const auth = new GmailAuth(store);
  const result = await renewExpiringWatches(store, id => auth.renewWatch(id));
  if (result.storageFailures > 0) throw Error('STORAGE_UNAVAILABLE');
  if (result.failed > 0) throw Error('GMAIL_UNAVAILABLE');
  return result;
}
