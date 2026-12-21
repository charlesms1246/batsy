import { getConnection, setConnection, clearConnection } from './state.js';

// Platform callback when the admin connects, edits or removes the connection.
// Atlassian deletes the graph data on removal, so only local state is cleared.
export async function onConnectionChange(request, store) {
  const { action, connectionId } = request;
  if (action === 'DELETED') {
    await clearConnection(store);
    return { success: true };
  }
  await setConnection({ connectionId, status: 'CONNECTED', updatedAt: new Date().toISOString() }, store);
  console.log('[graph] connection', action, connectionId);
  return { success: true };
}

export const validateConnection = async () => ({ success: true, message: 'No external system to reach.' });

// Admin page state (F4): not connected until the platform has called us once.
export async function connectionStatus(store) {
  const c = await getConnection(store);
  return c ? { connected: true, connectionId: c.connectionId } : { connected: false, connectionId: null };
}
