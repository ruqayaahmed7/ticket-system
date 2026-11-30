'use strict';
// End-to-end API test. Usage: node tests/api-test.js http://localhost:3100 <adminPassword>
// Needs a fresh data folder (DATA_DIR) and openpyxl-free: builds the Excel file from a fixture.
const BASE = process.argv[2];
const ADMIN_PW = process.argv[3];
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const DEFAULT_PW = 'Aa12341234';

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const r = await fetch(BASE + url, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'helpdesk', cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
  };
  return { get: u => call('GET', u), post: (u, b) => call('POST', u, b || {}), put: (u, b) => call('PUT', u, b || {}) };
}
async function login(c, username, pw, newPw) {
  let r = await c.post('/api/login', { username, password: pw });
  assert.equal(r.status, 200, `${username}: ${JSON.stringify(r.data)}`);
  if (r.data.user.must_change_password) {
    assert.equal((await c.get('/api/tickets')).status, 403, 'must change password first');
    r = await c.post('/api/change-password', { current: pw, password: newPw });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  return (await c.get('/api/me')).data.user;
}

(async () => {
  const admin = client();
  await login(admin, 'admin', ADMIN_PW, 'AdminPass123');
  console.log('✓ admin login');

  // ---- Excel import: Arabic headers, generated usernames, default password
  const xlsx = fs.readFileSync(path.join(__dirname, 'fixtures', 'employees.xlsx')).toString('base64');
  let r = await admin.post('/api/admin/users/import', { xlsx });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.created, 5, JSON.stringify(r.data));
  assert.equal(r.data.default_password, DEFAULT_PW);
  for (const u of ['ali.mohammed', 'ali.mohammed2', 'zainab.jawad', 'abdallah.jasim', 'omar.khalid']) {
    assert.ok(r.data.accounts_csv.includes(u), `missing username ${u}\n${r.data.accounts_csv}`);
  }
  r = await admin.post('/api/admin/users/import', { xlsx });
  assert.equal(r.data.created, 0); assert.equal(r.data.updated, 5);
  console.log('✓ Excel import: usernames first.third, duplicates numbered, re-import updates');

  r = await admin.get('/api/admin/users?q=zainab.jawad');
  const zainab = r.data.items[0];
  assert.equal(zainab.job_title, 'مبرمجة'); assert.equal(zainab.floor, '1'); assert.equal(zainab.must_change_password, 1);
  r = await admin.get('/api/admin/users?q=omar.khalid');
  const omarId = r.data.items[0].id;
  r = await admin.get('/api/admin/users?q=abdallah.jasim');
  const abdId = r.data.items[0].id;

  const meta = (await admin.get('/api/meta')).data;
  const team = n => meta.teams.find(t => t.name === n).id;
  const HD = team('الهيلب ديسك'), SOC = team('SOC');
  // omar -> helpdesk agent, abdallah -> SOC agent
  assert.equal((await admin.put(`/api/admin/users/${omarId}`, { role: 'agent', team_id: HD })).status, 200);
  assert.equal((await admin.put(`/api/admin/users/${abdId}`, { role: 'agent', team_id: SOC })).status, 200);
  console.log('✓ teams assigned');

  const emp = client(), hd = client(), soc = client();
  const empUser = await login(emp, 'ali.mohammed', DEFAULT_PW, 'AliNew12345');
  await login(hd, 'omar.khalid', DEFAULT_PW, 'OmarNew12345');
  await login(soc, 'abdallah.jasim', DEFAULT_PW, 'AbdNew12345');
  assert.equal(empUser.floor, '2');
  console.log('✓ default password forces change at first login');

  // Employee cannot change floor/room
  await emp.put('/api/me', { phone: '0770', floor: '9', room: '999' });
  const me = (await emp.get('/api/me')).data.user;
  assert.equal(me.floor, '2'); assert.equal(me.phone, '0770');
  console.log('✓ floor/room fixed for employee');

  // ---- Ticket goes to helpdesk automatically, no description/priority needed
  const sub = meta.subcategories.find(s => s.type === 'network');
  r = await emp.post('/api/tickets', { type: 'network', subcategory_id: sub.id, title: 'الإنترنت مقطوع', team_id: SOC, floor: '7' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const tid = r.data.id;
  let t = (await admin.get(`/api/tickets/${tid}`)).data.ticket;
  assert.equal(t.team_id, HD, 'employee cannot choose team');
  assert.equal(t.floor, '2', 'floor comes from profile');
  console.log('✓ new ticket lands in helpdesk with profile floor');

  assert.equal((await hd.get('/api/tickets?scope=queue')).data.total, 1);
  assert.equal((await soc.get('/api/tickets?scope=queue')).data.total, 0, 'SOC queue empty');
  assert.equal((await soc.post(`/api/tickets/${tid}/accept`)).status, 400, 'SOC cannot accept helpdesk ticket');
  assert.equal((await hd.post(`/api/tickets/${tid}/accept`)).status, 200);
  console.log('✓ queues separated by team');

  // ---- Transfer to SOC
  r = await hd.post(`/api/tickets/${tid}/transfer`, { team_id: SOC, note: 'اشتباه هجوم' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  t = (await admin.get(`/api/tickets/${tid}`)).data.ticket;
  assert.equal(t.team_id, SOC); assert.equal(t.status, 'new'); assert.equal(t.assigned_to, null);
  assert.equal((await soc.get('/api/tickets?scope=queue')).data.total, 1);
  assert.equal((await soc.get(`/api/tickets?scope=team&team_id=${HD}`)).data.items.every(x => x.team_id === SOC), true, 'agent team folder = own team only');
  assert.equal((await soc.post(`/api/tickets/${tid}/accept`)).status, 200);
  assert.equal((await soc.post(`/api/tickets/${tid}/resolve`, { note: 'حظر IP' })).status, 200);
  assert.equal((await emp.post(`/api/tickets/${tid}/confirm`, { rating: 4 })).status, 200);
  console.log('✓ helpdesk → SOC transfer, SOC accepts and resolves');

  r = await admin.get(`/api/tickets?scope=team&team_id=${SOC}`);
  assert.equal(r.data.total, 1);
  r = await admin.get('/api/admin/stats/overview');
  assert.ok(r.data.by_team.find(x => x.name === 'SOC'));
  r = await admin.get('/api/admin/stats/agents');
  assert.equal(r.data.items.find(x => x.username === 'abdallah.jasim').team_name, 'SOC');
  console.log('✓ team folders + stats');

  // ---- Visibility: agents can't see staff accounts
  assert.equal((await hd.get('/api/staff/stats/employee/abdallah.jasim')).status, 404);
  assert.equal((await hd.get('/api/staff/stats/employee/ali.mohammed')).status, 200);
  assert.equal((await admin.get('/api/staff/stats/employee/abdallah.jasim')).status, 200);
  assert.equal((await hd.get('/api/meta')).data.agents, undefined);
  assert.equal((await hd.get('/api/admin/users')).status, 403);
  console.log('✓ staff accounts visible to admin only');

  // Reset password -> default
  r = await admin.post(`/api/admin/users/${zainab.id}/reset-password`);
  assert.equal(r.data.temp_password, DEFAULT_PW);
  console.log('✓ reset to default password');

  console.log('\nALL API TESTS PASSED');
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
