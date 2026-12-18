const $ = selector => document.querySelector(selector);
let token;
let timer;
const element = (tag, text, className) => { const node = document.createElement(tag); node.textContent = text; if (className) node.className = className; return node; };
async function api(path, method = 'GET') {
  const res = await fetch(path, { method, headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
  if (!res.ok) throw new Error(`Relay returned ${res.status}`);
  return res.json();
}
function button(text, action, secondary = false) {
  const node = element('button', text, secondary ? 'secondary' : '');
  node.addEventListener('click', async () => { try { await action(); } catch (error) { $('#status').textContent = error.message; } });
  return node;
}
async function refresh() {
  const [devices, activity] = await Promise.all([api('/manage/devices'), api('/manage/activity')]);
  const container = $('#devices'); container.replaceChildren();
  if (!devices.length) container.append(element('p', 'No paired devices.'));
  for (const device of devices) {
    const card = element('div', '', 'device');
    card.append(element('strong', device.name), element('span', device.revoked ? 'Revoked' : device.online ? 'Online' : 'Offline', 'pill'), element('small', `Permissions: ${device.tools.join(', ')}`));
    if (!device.revoked) {
      const controls = element('div', '', 'row');
      controls.append(button('Issue client token', async () => {
        const result = await api(`/manage/devices/${device.id}/token`, 'POST');
        const credential = element('input', ''); credential.readOnly = true; credential.value = result.clientToken;
        card.append(element('small', `MCP endpoint: ${location.origin}/mcp/${device.id}`), credential);
        credential.select();
        // Clear the displayed secret on the next refresh or navigation.
      }), button('Revoke', async () => { if (confirm(`Revoke ${device.name}?`)) { await api(`/manage/devices/${device.id}/revoke`, 'POST'); await refresh(); } }, true));
      card.append(controls);
    }
    container.append(card);
  }
  $('#activity').replaceChildren(...activity.slice(-30).reverse().map(event => element('div', `${event.time} · ${event.action} · ${event.outcome}`, 'event')));
}
$('#connect').addEventListener('click', async () => {
  token = $('#owner').value; $('#owner').value = '';
  clearInterval(timer);
  try { await refresh(); $('#pair').disabled = false; $('#status').textContent = 'Connected'; timer = setInterval(() => refresh().catch(error => { $('#status').textContent = error.message; }), 10000); }
  catch (error) { token = undefined; $('#status').textContent = error.message; $('#pair').disabled = true; }
});
$('#pair').addEventListener('click', async () => {
  try { const result = await api('/manage/pair', 'POST'); $('#pairing').hidden = false; $('#code').value = result.code; $('#expiry').textContent = `Expires in ${Math.floor(result.expiresInMs / 1000)} seconds`; setTimeout(() => { $('#code').value = ''; $('#pairing').hidden = true; }, result.expiresInMs); }
  catch (error) { $('#status').textContent = error.message; }
});
