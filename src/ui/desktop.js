const $ = selector => document.querySelector(selector);
let token;
let timer;
let pending;
let busy = false;
function message(text) { $('#message').textContent = text; }
async function api(path, data) {
  const response = await fetch(`/desktop/${path}`, { method: data === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(data !== undefined && { body: JSON.stringify(data) }) });
  if (!response.ok) throw new Error(`Device returned ${response.status}`);
  return response.json();
}
function render(state) {
  $('#status').textContent = state.status;
  $('#workspace').textContent = `Workspace: ${state.workspace}`;
  $('#permissions').textContent = `Enabled tools: ${state.permissions.join(', ') || 'Available after pairing'}`;
  if (state.relay && !$('#relay').value) $('#relay').value = state.relay;
  pending = state.pending;
  $('#approval').hidden = !pending;
  if (pending) { $('#action').textContent = pending.name; $('#parameters').textContent = JSON.stringify(pending.args, null, 2); }
  else { $('#action').textContent = ''; $('#parameters').textContent = ''; }
  $('#connectDevice').disabled = busy || ['connected', 'connecting'].includes(state.status);
  $('#disconnectDevice').disabled = busy || ['disconnected','revoked','stopped'].includes(state.status);
  $('#revokeDevice').disabled = busy || !state.deviceId;
  $('#events').replaceChildren(...state.activity.slice(-30).reverse().map(item => {
    const row = document.createElement('div'); row.className = 'event'; row.textContent = `${item.time} · ${item.action} · ${item.outcome}`; return row;
  }));
}
async function refresh() { render(await api('status')); }
async function action(callback) {
  if (busy) return;
  busy = true;
  try { await callback(); await refresh(); message('Unlocked'); }
  catch (error) { message(error.message); }
  finally { busy = false; await refresh().catch(() => {}); }
}
$('#unlock').addEventListener('click', async () => {
  token = $('#token').value; $('#token').value = '';
  clearInterval(timer);
  try { await refresh(); for (const selector of ['#connection', '#history']) $(selector).hidden = false; message('Unlocked'); timer = setInterval(() => refresh().catch(error => message(error.message)), 500); }
  catch (error) { token = undefined; $('#connection').hidden = true; $('#history').hidden = true; message(error.message); }
});
$('#connectDevice').addEventListener('click', () => action(async () => {
  const code = $('#pairCode').value; $('#pairCode').value = '';
  await api('connect', { relay: $('#relay').value, code, name: $('#device').value });
}));
$('#disconnectDevice').addEventListener('click', () => action(() => api('disconnect', {})));
$('#revokeDevice').addEventListener('click', () => { if (confirm('Revoke this device from its relay?')) void action(() => api('revoke', {})); });
$('#allow').addEventListener('click', () => { if (pending) void action(() => api('decision', { requestId: pending.requestId, approve: true })); });
$('#deny').addEventListener('click', () => { if (pending) void action(() => api('decision', { requestId: pending.requestId, approve: false })); });

// The native wrapper waits for the module's event handlers before unlocking.
document.documentElement.dataset.orReady = 'true';
