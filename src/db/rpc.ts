import { database } from '../sync';

export async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await database().rpc(name, args);
  if (error) throw Error('STORAGE_UNAVAILABLE');
  return data as T;
}
