// Fills an empty demo database with fictional people and ~3 months of realistic ticket history.
// Uses the real server modules (db, auth, translit), so the data matches what the real system produces.
const { q, tx, defaultTeamId } = require('../src/db');
const auth = require('../src/auth');
const { usernameFromName } = require('../src/translit');

const DEMO_PASSWORD = 'demo1234';

// Deterministic RNG so every visitor sees the same story.
let seed = 20261130;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = arr => arr[Math.floor(rnd() * arr.length)];
const weighted = pairs => { let r = rnd() * pairs.reduce((s, p) => s + p[1], 0); for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; } return pairs[0][0]; };
const between = (a, b) => a + rnd() * (b - a);

const IT = 'قسم تقنية المعلومات';
const EMPLOYEES = [
  ['علي حسن محمد', 'محاسب', 'قسم الحسابات', 'شعبة الرواتب', '2', '201'],
  ['فاطمة جاسم حميد', 'محاسبة', 'قسم الحسابات', 'شعبة الرواتب', '2', '201'],
  ['أحمد ماجد سلمان', 'رئيس محاسبين', 'قسم الحسابات', 'شعبة الرواتب', '2', '202'],
  ['زهراء سلام كاظم', 'مدققة حسابات', 'قسم الحسابات', 'شعبة التدقيق', '2', '205'],
  ['محمد طارق عادل', 'مدقق حسابات', 'قسم الحسابات', 'شعبة التدقيق', '2', '205'],
  ['هدى باسم يوسف', 'مدققة', 'قسم الحسابات', 'شعبة التدقيق', '2', '206'],
  ['غدير صلاح مهدي', 'مدققة', 'قسم الحسابات', 'شعبة التدقيق', '2', '206'],
  ['سارة نبيل فارس', 'موظفة موارد بشرية', 'قسم الموارد البشرية', 'شعبة الأفراد', '3', '301'],
  ['حسين قاسم موسى', 'مسؤول شعبة الأفراد', 'قسم الموارد البشرية', 'شعبة الأفراد', '3', '302'],
  ['دعاء علي حسن', 'موظفة موارد بشرية', 'قسم الموارد البشرية', 'شعبة الأفراد', '3', '301'],
  ['ليث عماد صباح', 'مدرب', 'قسم الموارد البشرية', 'شعبة التدريب', '3', '305'],
  ['رسل منير هاشم', 'منسقة تدريب', 'قسم الموارد البشرية', 'شعبة التدريب', '3', '305'],
  ['فاطمة حسين عباس', 'مستشارة قانونية', 'قسم الشؤون القانونية', 'شعبة العقود', '4', '402'],
  ['مهند وليد خليل', 'مستشار قانوني', 'قسم الشؤون القانونية', 'شعبة العقود', '4', '402'],
  ['بتول رياض جمال', 'باحثة قانونية', 'قسم الشؤون القانونية', 'شعبة الدعاوى', '4', '404'],
  ['عمار سامي شاكر', 'محامي', 'قسم الشؤون القانونية', 'شعبة الدعاوى', '4', '404'],
  ['أسماء هاني جواد', 'موظفة صادرة وواردة', 'قسم الشؤون الإدارية', 'شعبة الصادرة والواردة', '2', '210'],
  ['مرتضى كامل جابر', 'موظف صادرة وواردة', 'قسم الشؤون الإدارية', 'شعبة الصادرة والواردة', '2', '210'],
  ['زيد ضياء محسن', 'مسؤول خدمات', 'قسم الشؤون الإدارية', 'شعبة الخدمات', '1', '120'],
  ['نور الهدى قاسم محمود', 'موظفة استعلامات', 'قسم الشؤون الإدارية', 'شعبة الخدمات', '1', '121'],
  ['حوراء غسان أمير', 'سكرتيرة', 'مكتب المدير العام', 'شعبة السكرتارية', '5', '501'],
  ['خالد رشيد نوري', 'مدير مكتب', 'مكتب المدير العام', 'شعبة السكرتارية', '5', '502'],
  ['شهد فراس مجيد', 'إحصائية', 'قسم التخطيط والمتابعة', 'شعبة الإحصاء', '4', '410'],
  ['عقيل مازن طه', 'مخطط', 'قسم التخطيط والمتابعة', 'شعبة التخطيط', '4', '411'],
  ['ملاك أيمن صادق', 'مخططة', 'قسم التخطيط والمتابعة', 'شعبة التخطيط', '4', '411'],
  ['ياسر فاضل جعفر', 'مبرمج', IT, 'شعبة البرمجيات', '1', '115'],
];
// [name, title, division, team name]
const STAFF = [
  ['عمر سعد خالد', 'مهندس دعم فني', 'شعبة الدعم الفني', 'الهيلب ديسك'],
  ['زينب كاظم جواد', 'مبرمجة دعم فني', 'شعبة الدعم الفني', 'الهيلب ديسك'],
  ['حيدر علي حسين', 'فني حاسبات', 'شعبة الدعم الفني', 'الهيلب ديسك'],
  ['مريم عدنان قاسم', 'فنية حاسبات', 'شعبة الدعم الفني', 'الهيلب ديسك'],
  ['عبد الله كريم جاسم', 'محلل أمن معلومات', 'شعبة أمن المعلومات', 'SOC'],
  ['سجاد هادي مهدي', 'مهندس أمن معلومات', 'شعبة أمن المعلومات', 'SOC'],
  ['مصطفى رعد ناصر', 'مهندس شبكات', 'شعبة الشبكات', 'NOC'],
  ['كرار جبار عباس', 'مهندس شبكات', 'شعبة الشبكات', 'NOC'],
];

function seedDemo() {
  const hash = auth.hashPassword(DEMO_PASSWORD);
  const now = Date.now();
  const iso = t => new Date(t).toISOString();
  const deptDiv = (dept, div) => {
    q.run('INSERT OR IGNORE INTO departments(name) VALUES (?)', dept);
    const d = q.get('SELECT id FROM departments WHERE name = ?', dept).id;
    q.run('INSERT OR IGNORE INTO divisions(department_id, name) VALUES (?, ?)', d, div);
    return [d, q.get('SELECT id FROM divisions WHERE department_id = ? AND name = ?', d, div).id];
  };
  const uniq = base => { let u = base; for (let i = 2; q.get('SELECT id FROM users WHERE username = ?', u); i++) u = base + i; return u; };
  const accounts = {};

  tx(() => {
    // Admin from first boot: set the demo password and skip the forced change.
    q.run(`UPDATE users SET password_hash = ?, must_change_password = 0, full_name = 'مدير النظام', job_title = 'مدير النظام'
      WHERE username = 'admin'`, hash);
    const teams = Object.fromEntries(q.all('SELECT id, name FROM teams').map(t => [t.name, t.id]));
    const emps = [];
    for (const [name, title, dept, div, floor, room] of EMPLOYEES) {
      const [d, v] = deptDiv(dept, div);
      const u = uniq(usernameFromName(name));
      const id = q.run(`INSERT INTO users(username, full_name, job_title, password_hash, role, department_id, division_id, floor, room,
        phone, must_change_password, created_at) VALUES (?, ?, ?, ?, 'employee', ?, ?, ?, ?, ?, 0, ?)`,
      u, name, title, hash, d, v, floor, room, '0770000' + String(1000 + emps.length).slice(-4), iso(now - 100 * 864e5)).lastInsertRowid;
      emps.push({ id, u, d, v, floor, room, weight: 1 });
    }
    // A few "frequent reporters" make the per-employee stats interesting.
    emps[0].weight = 5; emps[3].weight = 3; emps[16].weight = 4; emps[20].weight = 3;
    const staff = {};
    for (const [name, title, div, team] of STAFF) {
      const [d, v] = deptDiv(IT, div);
      const u = uniq(usernameFromName(name));
      const id = q.run(`INSERT INTO users(username, full_name, job_title, password_hash, role, team_id, department_id, division_id, floor,
        room, must_change_password, created_at) VALUES (?, ?, ?, ?, 'agent', ?, ?, ?, '1', '104', 0, ?)`,
      u, name, title, hash, teams[team], d, v, iso(now - 100 * 864e5)).lastInsertRowid;
      (staff[team] = staff[team] || []).push({ id, u });
    }
    accounts.employee = emps[0].u;
    accounts.helpdesk = staff['الهيلب ديسك'][0].u;
    accounts.soc = staff.SOC[0].u;
    accounts.noc = staff.NOC[0].u;

    const subs = q.all('SELECT id, type, name FROM subcategories');
    const TYPE_AR = { pc: 'حاسبة', printer: 'طابعة', scanner: 'سكانر', network: 'شبكة / إنترنت', account: 'حساب / باسورد', software: 'برامج', other: 'أخرى' };
    const empPool = emps.flatMap(e => Array(e.weight).fill(e));
    const HD = teams['الهيلب ديسك'];
    // Keep work events inside office hours (Sun–Thu, 08:00–16:00) so timelines look real.
    const office = t => {
      const d = new Date(t);
      if (d.getHours() >= 16) { d.setDate(d.getDate() + 1); d.setHours(8, 30 + Math.floor(rnd() * 60), 0, 0); }
      else if (d.getHours() < 8) d.setHours(8, 30 + Math.floor(rnd() * 60), 0, 0);
      while (d.getDay() === 5 || d.getDay() === 6) d.setDate(d.getDate() + 1);
      return Math.min(d.getTime(), now - 3 * 60000);
    };
    const ev = (tid, uid, action, from, to, note, t) =>
      q.run(`INSERT INTO ticket_events(ticket_id, user_id, action, from_status, to_status, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        tid, uid, action, from, to, note || null, iso(t));
    const RESOLUTIONS = {
      pc: ['إعادة تشغيل وتحديث التعريفات', 'تنظيف الحاسبة من البرامج غير الضرورية', 'تبديل الباور سبلاي', 'إضافة رام'],
      printer: ['إزالة الورق العالق', 'تبديل التونر', 'إعادة تعريف الطابعة على الحاسبة', 'تنظيف الرأس'],
      scanner: ['إعادة تنصيب التعريف', 'تبديل كيبل USB'],
      network: ['إعادة تشغيل السويچ بالطابق', 'تبديل كيبل الشبكة', 'تصحيح إعدادات IP', 'تبديل بورت السويچ'],
      account: ['تصفير الباسورد', 'فك قفل الحساب', 'إضافة الصلاحية المطلوبة'],
      software: ['تنصيب البرنامج', 'إعادة تنصيب البرنامج', 'تفعيل الترخيص'],
      other: ['تم الحل'],
    };

    const findEmp = u => emps.find(x => x.u === u);
    // Live tickets so every demo role has something to act on right away.
    // [hoursAgo, status, requester, type, transfer target, helpdesk agent, team agent]
    const hdMe = staff['الهيلب ديسك'][0], socMe = staff.SOC[0], nocMe = staff.NOC[0];
    const LIVE = [
      [0.5, 'new', null, 'printer'], [0.9, 'new', null, 'pc'], [1.6, 'new', null, 'software'], [2.4, 'new', null, 'scanner'],
      [3.5, 'new', null, 'account'], [1.2, 'new', null, 'network', teams.NOC], [2.1, 'new', null, 'network', teams.NOC],
      [1.8, 'new', null, 'account', teams.SOC],
      [4, 'in_progress', null, 'pc', null, hdMe], [5, 'in_progress', null, 'printer', null, hdMe], [6, 'waiting_user', null, 'software', null, hdMe],
      [7, 'in_progress', null, 'network', teams.NOC, null, nocMe], [8, 'in_progress', null, 'account', teams.SOC, null, socMe],
      [20, 'waiting_user', findEmp(accounts.employee), 'printer', null, hdMe],
      [26, 'resolved', findEmp(accounts.employee), 'pc'], [28, 'resolved', null, 'printer'], [30, 'resolved', null, 'network', teams.NOC],
      [22, 'reopened', null, 'printer', null, hdMe], [3, 'accepted', findEmp(accounts.employee), 'network'],
    ];
    // ~70 days of history, working days (Sun–Thu), office hours; then the live tickets.
    const N = 230;
    for (let n = 0; n < N + LIVE.length; n++) {
      const live = n >= N ? LIVE[n - N] : null;
      let created;
      if (live) created = now - live[0] * 36e5;
      else {
        const daysAgo = 3 + Math.pow(rnd(), 1.15) * 67;
        created = now - daysAgo * 864e5;
        const day = new Date(created);
        if (day.getDay() === 5 || day.getDay() === 6) created -= 2 * 864e5;           // skip Fri/Sat
        const cd = new Date(created); cd.setHours(8 + Math.floor(rnd() * 7), Math.floor(rnd() * 60), 0, 0);
        created = Math.min(cd.getTime(), now - 20 * 60000);
      }
      const type = live ? live[3] : weighted([['printer', 28], ['pc', 25], ['network', 15], ['account', 12], ['software', 10], ['scanner', 6], ['other', 4]]);
      const sub = pick(subs.filter(s => s.type === type));
      const e = (live && live[2]) || pick(empPool);
      const ageH = (now - created) / 36e5;
      let team = HD;
      let target = null;
      if (live) target = live[4] || null;
      else {
        if (type === 'network' && rnd() < 0.6) target = teams.NOC;
        if (type === 'account' && rnd() < 0.3) target = teams.SOC;
      }

      // History (older than 3 days) is done; the live set carries the in-flight work.
      let status = live ? live[1] : weighted([['closed', 30], ['cancelled', 1]]);

      const tid = q.run(`INSERT INTO tickets(requester_id, type, subcategory_id, priority, title, description, department_id, division_id,
        floor, room, status, team_id, created_at, updated_at) VALUES (?, ?, ?, 'normal', ?, '', ?, ?, ?, ?, 'new', ?, ?, ?)`,
      e.id, type, sub.id, `${TYPE_AR[type]}: ${sub.name}`, e.d, e.v, e.floor, e.room, team, iso(created), iso(created)).lastInsertRowid;
      q.run('UPDATE tickets SET number = ? WHERE id = ?', `HD-${new Date(created).getFullYear()}-${String(tid).padStart(6, '0')}`, tid);
      ev(tid, e.id, 'created', null, 'new', null, created);

      if (status === 'new' && !target) continue;
      if (status === 'cancelled') {
        const t = created + between(5, 40) * 60000;
        q.run(`UPDATE tickets SET status = 'cancelled', closed_at = ?, closed_by = 'requester', updated_at = ? WHERE id = ?`, iso(t), iso(t), tid);
        ev(tid, e.id, 'cancelled', 'new', 'cancelled', null, t);
        continue;
      }
      // Helpdesk accepts
      let t = created + between(4, ageH < 3 ? 25 : 95) * 60000;
      const hd = (live && live[5]) || pick(staff['الهيلب ديسك']);
      let agent = hd;
      q.run('UPDATE tickets SET status = ?, assigned_to = ?, first_agent_id = ?, accepted_at = ? WHERE id = ?', 'accepted', hd.id, hd.id, iso(t), tid);
      ev(tid, hd.id, 'accepted', 'new', 'accepted', null, t);
      if (target) {
        const tname = target === teams.NOC ? 'NOC' : 'SOC';
        t += between(10, 60) * 60000;
        const note = tname === 'NOC' ? pick(['مشكلة بسويچ الطابق', 'انقطاع بالبورت', 'بطء بالشبكة الداخلية']) : pick(['محاولات دخول مشبوهة', 'رسالة تصيّد بالبريد', 'قفل متكرر للحساب']);
        q.run(`UPDATE tickets SET team_id = ?, assigned_to = NULL, status = 'new' WHERE id = ?`, target, tid);
        ev(tid, hd.id, 'transferred', 'accepted', 'new', `تحويل من الهيلب ديسك إلى ${tname} — ${note}`, t);
        if (status === 'new') { q.run('UPDATE tickets SET updated_at = ? WHERE id = ?', iso(t), tid); continue; }
        agent = (live && live[6]) || pick(staff[tname]);
        t += between(5, 60) * 60000;
        q.run(`UPDATE tickets SET status = 'accepted', assigned_to = ? WHERE id = ?`, agent.id, tid);
        ev(tid, agent.id, 'accepted', 'new', 'accepted', null, t);
      }
      if (status === 'accepted') { q.run('UPDATE tickets SET updated_at = ? WHERE id = ?', iso(Math.min(t, now)), tid); continue; }
      t += between(5, 40) * 60000;
      q.run(`UPDATE tickets SET status = 'in_progress' WHERE id = ?`, tid);
      ev(tid, agent.id, 'started', 'accepted', 'in_progress', null, t);
      if (status === 'in_progress' || status === 'waiting_user') {
        if (status === 'waiting_user') {
          t += between(10, 60) * 60000;
          q.run(`UPDATE tickets SET status = 'waiting_user' WHERE id = ?`, tid);
          ev(tid, agent.id, 'waiting_user', 'in_progress', 'waiting_user', 'شنو رقم الحاسبة المكتوب على الملصق؟', t);
          q.run(`INSERT INTO notifications(user_id, ticket_id, message, is_read, created_at) VALUES (?, ?, ?, 0, ?)`,
            e.id, tid, 'تكتك ينتظر ردك: شنو رقم الحاسبة المكتوب على الملصق؟', iso(t));
        }
        q.run('UPDATE tickets SET updated_at = ? WHERE id = ?', iso(Math.min(t, now)), tid);
        continue;
      }
      // Resolve (maybe reopen once first)
      const resolveOnce = () => {
        t += between(0.4, ageH < 30 ? 4 : 26) * 36e5;
        t = live ? Math.min(t, now - 5 * 60000) : office(t);
        const note = pick(RESOLUTIONS[type]);
        q.run(`UPDATE tickets SET status = 'resolved', resolution = ?, resolved_at = ? WHERE id = ?`, note, iso(t), tid);
        ev(tid, agent.id, 'resolved', 'in_progress', 'resolved', note, t);
      };
      resolveOnce();
      const reopen = status === 'reopened' || (status === 'closed' && rnd() < 0.07);
      if (reopen) {
        t += between(0.5, 6) * 36e5; t = Math.min(t, now - 4 * 60000);
        q.run(`UPDATE tickets SET status = 'reopened', reopened_at = ?, reopen_count = reopen_count + 1, resolved_at = NULL WHERE id = ?`, iso(t), tid);
        ev(tid, e.id, 'reopened', 'resolved', 'reopened', pick(['المشكلة رجعت', 'بعدها ما تشتغل', 'اشتغلت يوم وحد ورجعت']), t);
        if (status === 'reopened') {
          q.run(`INSERT INTO notifications(user_id, ticket_id, message, is_read, created_at) VALUES (?, ?, ?, 0, ?)`,
            agent.id, tid, 'تكت انعاد فتحه ورجع إلك', iso(t));
          q.run('UPDATE tickets SET updated_at = ? WHERE id = ?', iso(t), tid);
          continue;
        }
        t += between(10, 60) * 60000;
        q.run(`UPDATE tickets SET status = 'in_progress' WHERE id = ?`, tid);
        ev(tid, agent.id, 'accepted', 'reopened', 'accepted', null, t);
        resolveOnce();
      }
      if (status === 'resolved') { q.run('UPDATE tickets SET updated_at = ? WHERE id = ?', iso(t), tid); continue; }
      // Closed: confirmed by the employee (with rating) or auto-closed.
      const byUser = rnd() < 0.75;
      t += byUser ? between(0.2, 20) * 36e5 : 3 * 864e5;
      t = byUser ? office(t) : Math.min(t, now - 3 * 60000);
      const rating = byUser ? weighted([[5, 55], [4, 30], [3, 10], [2, 5]]) : null;
      q.run(`UPDATE tickets SET status = 'closed', closed_at = ?, closed_by = ?, rating = ?, updated_at = ? WHERE id = ?`,
        iso(t), byUser ? 'requester' : 'auto', rating, iso(t), tid);
      ev(tid, byUser ? e.id : null, byUser ? 'closed' : 'auto_closed', 'resolved', 'closed', byUser ? null : 'أُغلق تلقائياً بعد 3 أيام بدون رد', t);
    }
  });
  return accounts;
}

module.exports = { seedDemo, DEMO_PASSWORD };
