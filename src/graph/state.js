import { kvs } from '@forge/kvs';

const KEY = 'graph:connection';

export const getConnection = (store = kvs) => store.get(KEY).then((v) => v ?? null);
export const setConnection = (value, store = kvs) => store.set(KEY, value);
export const clearConnection = (store = kvs) => store.delete(KEY);
