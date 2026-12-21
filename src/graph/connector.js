import { getConnection, setConnection, clearConnection } from './state.js';

// Platform callback when the admin connects, edits or removes the connection.
// Atlassian deletes the graph data on removal, so only local state is cleared.
export async function onConnectionChange(request, store) {
  const { action, connectionId, name } = request;
  if (action === 'DELETED') {
    await clearConnection(store);
    return { success: true };
  }
  await setConnection({ connectionId, name: name ?? null, status: 'CONNECTED', connectedAt: new Date().toISOString() }, store);
  console.log('[graph] connection', action, connectionId);
  return { success: true };
}

// Admin page state (F4): not connected until the platform has called us once.
export async function connectionStatus(store) {
  const c = await getConnection(store);
  return c ? { connected: true, connectionId: c.connectionId } : { connected: false, connectionId: null };
}
