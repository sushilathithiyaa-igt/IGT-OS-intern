// New commitments to an active client need a confirmed owner (M6A). Suites that create projects or targets give their client one first, the way leadership does.
export async function ensureOwner(call, clientId, ownerId) {
  const now = await (await call(`/api/ownership/clients/${clientId}`)).json();
  if (now.primary) return;
  const r = await call(`/api/ownership/clients/${clientId}/owners`, { method: 'PUT', body: JSON.stringify({ primaryId: ownerId }) });
  if (r.status !== 200) throw new Error(`owner: ${r.status} ${await r.text()}`);
}
