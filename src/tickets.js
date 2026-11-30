'use strict';
const { q, tx, now, getSetting, defaultTeamId } = require('./db');

const TYPES = {
  pc: 'حاسبة', printer: 'طابعة', scanner: 'سكانر', network: 'شبكة / إنترنت',
  account: 'حساب / باسورد', software: 'برامج', other: 'أخرى',
};
const PRIORITIES = { normal: 'عادي', urgent: 'مستعجل', critical: 'توقف عمل' };
const STATUSES = {
  new: 'جديدة', accepted: 'مقبولة', in_progress: 'قيد العمل', waiting_user: 'بانتظار الموظف',
  resolved: 'تم الحل', closed: 'مغلقة', reopened: 'معاد فتحها', cancelled: 'ملغاة',
};
const OPEN_STATUSES = ['new', 'accepted', 'in_progress', 'waiting_user', 'reopened'];

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

function notify(userId, ticketId, message) {
  if (!userId) return;
  q.run('INSERT INTO notifications(user_id, ticket_id, message, created_at) VALUES (?, ?, ?, ?)',
    userId, ticketId, message, now());
}
// Notify the active agents of one team (admins are notified separately where needed).
function notifyTeam(teamId, ticketId, message, exceptId) {
  for (const u of q.all(`SELECT id FROM users WHERE role = 'agent' AND team_id = ? AND active = 1`, teamId)) {
    if (u.id !== exceptId) notify(u.id, ticketId, message);
  }
}
const teamName = id => (q.get('SELECT name FROM teams WHERE id = ?', id) || {}).name || '';
function notifyRole(role, ticketId, message, exceptId) {
  for (const u of q.all('SELECT id FROM users WHERE role = ? AND active = 1', role)) {
    if (u.id !== exceptId) notify(u.id, ticketId, message);
  }
}

function addEvent(ticketId, userId, action, fromStatus, toStatus, note) {
  return q.run(`INSERT INTO ticket_events(ticket_id, user_id, action, from_status, to_status, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`, ticketId, userId, action, fromStatus, toStatus, note || null, now()).lastInsertRowid;
}

function getTicketRaw(id) {
  const t = q.get('SELECT * FROM tickets WHERE id = ?', id);
  if (!t) throw new HttpError(404, 'التكت غير موجود');
  return t;
}

function canView(user, t) {
  return user.role !== 'employee' || t.requester_id === user.id;
}

// Open tickets on the same asset (or same requester+type when no asset) — used to warn about duplicates.
function findDuplicates({ requesterId, assetId, type }) {
  const ph = OPEN_STATUSES.map(() => '?').join(',');
  if (assetId) {
    return q.all(`SELECT id, number, title, status FROM tickets WHERE asset_id = ? AND status IN (${ph})`,
      assetId, ...OPEN_STATUSES);
  }
  return q.all(`SELECT id, number, title, status FROM tickets
    WHERE requester_id = ? AND type = ? AND status IN (${ph})`, requesterId, type, ...OPEN_STATUSES);
}

function createTicket(user, body) {
  const type = String(body.type || '');
  if (!TYPES[type]) throw new HttpError(400, 'اختر نوع المشكلة');
  const priority = PRIORITIES[body.priority] ? body.priority : 'normal';
  const teamId = defaultTeamId(); // employee never picks a team: everything lands at the helpdesk first
  const title = String(body.title || '').trim().slice(0, 150);
  const description = String(body.description || '').trim().slice(0, 5000);
  if (!title) throw new HttpError(400, 'اكتب عنوان مختصر للمشكلة');


  let subId = body.subcategory_id ? Number(body.subcategory_id) : null;
  if (subId) {
    const s = q.get('SELECT * FROM subcategories WHERE id = ? AND type = ?', subId, type);
    if (!s) subId = null;
  }

  let assetId = null;
  let assetTagText = null;
  if (body.asset_id) {
    const a = q.get('SELECT * FROM assets WHERE id = ? AND active = 1', Number(body.asset_id));
    if (a) assetId = a.id;
  } else if (body.asset_tag) {
    const tag = String(body.asset_tag).trim().slice(0, 60);
    const a = q.get('SELECT * FROM assets WHERE asset_tag = ? AND active = 1', tag);
    if (a) assetId = a.id; else assetTagText = tag || null;
  }

  if (!body.force) {
    const dups = findDuplicates({ requesterId: user.id, assetId, type });
    if (dups.length) throw new HttpError(409, 'عندك تكت مفتوح على نفس الجهاز/النوع', { duplicates: dups });
  }

  // Location is fixed from the employee's profile (set by the admin), not typed per ticket.
  const floor = user.floor || null;
  const room = user.room || null;
  const ts = now();

  return tx(() => {
    const id = q.run(`INSERT INTO tickets(requester_id, type, subcategory_id, asset_id, asset_tag_text, priority,
        title, description, department_id, division_id, floor, room, status, created_at, updated_at, team_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`,
    user.id, type, subId, assetId, assetTagText, priority, title, description,
    user.department_id, user.division_id, floor, room, ts, ts, teamId).lastInsertRowid;
    const number = `HD-${new Date().getFullYear()}-${String(id).padStart(6, '0')}`;
    q.run('UPDATE tickets SET number = ? WHERE id = ?', number, id);
    addEvent(id, user.id, 'created', null, 'new', null);
    notifyTeam(teamId, id, `تكت جديد ${number}: ${title}`);
    if (priority === 'critical') notifyRole('admin', id, `تكت توقف عمل ${number}: ${title}`);
    return Number(id);
  });
}

/**
 * Ticket workflow. Every state change goes through here so rules live in one place.
 *  employee: cancel (new only), confirm (resolved -> closed), reopen (resolved/closed -> reopened), comment
 *  agent:    accept, start, wait_user, resolve, release, comment
 *  admin:    everything an agent can do on any ticket + assign
 */
function act(user, ticketId, action, body = {}) {
  return tx(() => {
    const t = getTicketRaw(ticketId);
    if (!canView(user, t)) throw new HttpError(403, 'ما عندك صلاحية');
    const isRequester = t.requester_id === user.id;
    const isAssignee = t.assigned_to === user.id;
    const isAdmin = user.role === 'admin';
    const isStaff = user.role === 'agent' || isAdmin;
    const note = String(body.note || '').trim().slice(0, 5000);
    const ts = now();
    const from = t.status;
    const set = (fields) => {
      const keys = Object.keys(fields);
      const assigns = [...keys.map(k => `${k} = ?`), 'updated_at = ?'].join(', ');
      q.run(`UPDATE tickets SET ${assigns} WHERE id = ?`, ...keys.map(k => fields[k]), ts, t.id);
    };
    const need = (cond, msg) => { if (!cond) throw new HttpError(400, msg); };
    const label = t.number;

    switch (action) {
      case 'accept': {
        need(isStaff, 'فقط موظف الهيلب ديسك يكدر يقبل التكت');
        need(['new', 'reopened'].includes(from), 'التكت مو بحالة تسمح بالقبول');
        // A reopened ticket is reserved for its previous agent until the timeout releases it.
        need(!t.assigned_to || isAssignee || isAdmin, 'هذا التكت محجوز لموظف آخر');
        need(isAdmin || isAssignee || user.team_id === t.team_id, 'هذا التكت تابع لفريق آخر');
        set({
          status: 'accepted', assigned_to: user.id,
          first_agent_id: t.first_agent_id || user.id,
          accepted_at: t.accepted_at || ts,
        });
        addEvent(t.id, user.id, 'accepted', from, 'accepted', note);
        notify(t.requester_id, t.id, `تكتك ${label} استلمه ${user.full_name}`);
        break;
      }
      case 'start': {
        need(isAssignee || isAdmin, 'التكت مو مسند إلك');
        need(['accepted', 'waiting_user'].includes(from), 'ما يصير تبدي العمل بهذي الحالة');
        set({ status: 'in_progress' });
        addEvent(t.id, user.id, 'started', from, 'in_progress', note);
        break;
      }
      case 'wait_user': {
        need(isAssignee || isAdmin, 'التكت مو مسند إلك');
        need(['accepted', 'in_progress'].includes(from), 'حالة غير صحيحة');
        need(note, 'اكتب شنو تحتاج من الموظف');
        set({ status: 'waiting_user' });
        addEvent(t.id, user.id, 'waiting_user', from, 'waiting_user', note);
        notify(t.requester_id, t.id, `التكت ${label} ينتظر ردك: ${note.slice(0, 80)}`);
        break;
      }
      case 'resolve': {
        need(isAssignee || isAdmin, 'التكت مو مسند إلك');
        need(['accepted', 'in_progress', 'waiting_user'].includes(from), 'حالة غير صحيحة');
        need(note, 'اكتب شنو كان الحل');
        set({ status: 'resolved', resolution: note, resolved_at: ts });
        addEvent(t.id, user.id, 'resolved', from, 'resolved', note);
        notify(t.requester_id, t.id,
          `التكت ${label} تم حله. أكّد الإغلاق أو أعد فتحه إذا المشكلة باقية (يُغلق تلقائياً بعد ${getSetting('auto_close_days')} أيام)`);
        break;
      }
      case 'release': {
        need(isAssignee || isAdmin, 'التكت مو مسند إلك');
        need(['accepted', 'in_progress', 'waiting_user', 'reopened'].includes(from), 'حالة غير صحيحة');
        const to = t.reopen_count > 0 ? 'reopened' : 'new';
        set({ status: to, assigned_to: null });
        addEvent(t.id, user.id, 'released', from, to, note);
        notifyTeam(t.team_id, t.id, `التكت ${label} رجع للطابور`, user.id);
        break;
      }
      case 'assign': {
        need(isAdmin, 'فقط الأدمن يكدر يوزع التكتات');
        need(OPEN_STATUSES.includes(from), 'التكت مغلق');
        const agent = q.get(`SELECT id, full_name FROM users WHERE id = ? AND role IN ('agent','admin') AND active = 1`,
          Number(body.agent_id));
        need(agent, 'اختر موظف هيلب ديسك');
        const to = ['new', 'reopened'].includes(from) ? 'accepted' : from;
        set({
          status: to, assigned_to: agent.id, first_agent_id: t.first_agent_id || agent.id,
          accepted_at: t.accepted_at || ts,
        });
        addEvent(t.id, user.id, 'assigned', from, to, `إسناد إلى ${agent.full_name}${note ? ' — ' + note : ''}`);
        notify(agent.id, t.id, `تم إسناد التكت ${label} إليك`);
        break;
      }
      case 'confirm': {
        need(isRequester, 'فقط صاحب التكت يأكد الإغلاق');
        need(from === 'resolved', 'التكت مو بحالة "تم الحل"');
        const rating = Number(body.rating);
        set({ status: 'closed', closed_at: ts, closed_by: 'requester',
          rating: rating >= 1 && rating <= 5 ? rating : null });
        addEvent(t.id, user.id, 'closed', from, 'closed', note);
        notify(t.assigned_to, t.id, `${user.full_name} أكد إغلاق التكت ${label}`);
        break;
      }
      case 'reopen': {
        need(isRequester, 'فقط صاحب التكت يكدر يعيد فتحه');
        need(note, 'اكتب ليش المشكلة ما انحلت');
        if (from === 'closed') {
          const days = Number(getSetting('reopen_window_days'));
          need(t.closed_at && (Date.now() - new Date(t.closed_at)) < days * 86400000,
            `ما يصير تعيد فتح تكت مغلق من أكثر من ${days} أيام، افتح تكت جديد`);
        } else need(from === 'resolved', 'التكت مو بحالة تسمح بإعادة الفتح');
        // Goes back to the agent who resolved it.
        set({ status: 'reopened', reopened_at: ts, reopen_count: t.reopen_count + 1,
          resolved_at: null, closed_at: null, closed_by: null, rating: null });
        addEvent(t.id, user.id, 'reopened', from, 'reopened', note);
        if (t.assigned_to) {
          notify(t.assigned_to, t.id, `التكت ${label} انعاد فتحه: ${note.slice(0, 80)}`);
        } else notifyTeam(t.team_id, t.id, `التكت ${label} انعاد فتحه`);
        break;
      }
      case 'cancel': {
        need(isRequester || isAdmin, 'ما عندك صلاحية');
        need(from === 'new' || (isAdmin && OPEN_STATUSES.includes(from)), 'تكدر تلغي التكت فقط قبل ما ينقبل');
        set({ status: 'cancelled', closed_at: ts, closed_by: isRequester ? 'requester' : 'admin' });
        addEvent(t.id, user.id, 'cancelled', from, 'cancelled', note);
        if (t.assigned_to && t.assigned_to !== user.id) notify(t.assigned_to, t.id, `التكت ${label} انلغى`);
        break;
      }
      case 'comment': {
        need(note, 'اكتب التعليق');
        need(isRequester || isAssignee || isAdmin || (isStaff && !t.assigned_to), 'ما عندك صلاحية تعلّق');
        need(!['closed', 'cancelled'].includes(from), 'التكت مغلق');
        // Employee replying to "waiting for you" moves the ticket back to in progress.
        const to = isRequester && from === 'waiting_user' ? 'in_progress' : from;
        if (to !== from) set({ status: to }); else set({});
        addEvent(t.id, user.id, 'comment', from, to, note);
        if (isRequester) notify(t.assigned_to, t.id, `رد جديد من ${user.full_name} على ${label}`);
        else notify(t.requester_id, t.id, `رد جديد على تكتك ${label}`);
        break;
      }
      case 'transfer': {
        // Helpdesk (or whoever holds the ticket) hands it to another team: SOC, NOC, ...
        need(isAdmin || isAssignee || user.team_id === t.team_id, 'ما تكدر تحوّل تكت مو تابع لفريقك');
        need(OPEN_STATUSES.includes(from), 'التكت مغلق');
        const target = q.get('SELECT id, name FROM teams WHERE id = ?', Number(body.team_id));
        need(target, 'اختر الفريق');
        need(target.id !== t.team_id, 'التكت أصلاً عند هذا الفريق');
        const fromName = teamName(t.team_id);
        set({ team_id: target.id, assigned_to: null, status: 'new', escalated_at: null });
        addEvent(t.id, user.id, 'transferred', from, 'new', `تحويل من ${fromName} إلى ${target.name}${note ? ' — ' + note : ''}`);
        notifyTeam(target.id, t.id, `تكت محوّل إلى ${target.name}: ${label}`);
        notify(t.requester_id, t.id, `تكتك ${label} تحوّل إلى ${target.name}`);
        break;
      }
      default:
        throw new HttpError(400, 'إجراء غير معروف');
    }
    return getTicketRaw(t.id);
  });
}

// Periodic rules: reopened-ticket timeout, unaccepted-ticket escalation, auto-close.
function runJobs() {
  const ts = now();
  const reopenHours = Number(getSetting('reopen_accept_hours'));
  const autoCloseDays = Number(getSetting('auto_close_days'));
  const escalateMin = Number(getSetting('new_escalate_minutes'));

  tx(() => {
    const stale = q.all(`SELECT * FROM tickets WHERE status = 'reopened' AND assigned_to IS NOT NULL
      AND reopened_at < ?`, new Date(Date.now() - reopenHours * 3600000).toISOString());
    for (const t of stale) {
      q.run('UPDATE tickets SET assigned_to = NULL, updated_at = ? WHERE id = ?', ts, t.id);
      addEvent(t.id, null, 'auto_released', 'reopened', 'reopened',
        `لم يُقبل خلال ${reopenHours} ساعة فرجع للطابور العام`);
      notifyTeam(t.team_id, t.id, `التكت ${t.number} المعاد فتحه رجع للطابور`);
      notifyRole('admin', t.id, `التكت ${t.number} المعاد فتحه ما انقبل من موظفه خلال ${reopenHours} ساعة`);
    }

    const unaccepted = q.all(`SELECT * FROM tickets WHERE status = 'new' AND escalated_at IS NULL
      AND created_at < ?`, new Date(Date.now() - escalateMin * 60000).toISOString());
    for (const t of unaccepted) {
      q.run('UPDATE tickets SET escalated_at = ? WHERE id = ?', ts, t.id);
      notifyRole('admin', t.id, `التكت ${t.number} ما انقبل من ${escalateMin} دقيقة`);
    }

    const toClose = q.all(`SELECT * FROM tickets WHERE status = 'resolved' AND resolved_at < ?`,
      new Date(Date.now() - autoCloseDays * 86400000).toISOString());
    for (const t of toClose) {
      q.run(`UPDATE tickets SET status = 'closed', closed_at = ?, closed_by = 'auto', updated_at = ? WHERE id = ?`,
        ts, ts, t.id);
      addEvent(t.id, null, 'auto_closed', 'resolved', 'closed', `أُغلق تلقائياً بعد ${autoCloseDays} أيام بدون رد`);
    }
  });
}

module.exports = {
  TYPES, PRIORITIES, STATUSES, OPEN_STATUSES, HttpError,
  createTicket, act, runJobs, canView, getTicketRaw, notify, addEvent,
};
