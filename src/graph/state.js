import * as repo from '../db/repo.js';

const CONNECTOR = 'connector';
const INSTALLER = 'installer';

export const getConnection = (store = repo) => store.getState(CONNECTOR);
export const setConnection = (value, store = repo) => store.setState(CONNECTOR, value);
export const clearConnection = (store = repo) => store.setState(CONNECTOR, null);
export const getInstaller = (store = repo) => store.getState(INSTALLER);
export const setInstaller = (value, store = repo) => store.setState(INSTALLER, value);
