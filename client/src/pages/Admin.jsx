import React, { useEffect, useState } from 'react';
import { api } from '../api.js';

const STATUS_AR = { pending: 'انتظار', confirmed: 'مؤكد', completed: 'تمت', cancelled: 'ملغي', no_show: 'لم يحضر' };
const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export default function Admin() {
  const [token, setToken] = useState(sessionStorage.getItem('mw_token') || '');
  const [tab, setTab] = useState('today');
  const [error, setError] = useState('');

  function onLogin(t) {
    sessionStorage.setItem('mw_token', t);
    setToken(t);
  }

  if (!token) return <Login onLogin={onLogin} />;

  return (
    <div className="card wide">
      <div className="admin-head">
        <h2>لوحة الإدارة</h2>
        <button className="btn" onClick={() => { sessionStorage.removeItem('mw_token'); setToken(''); }}>خروج</button>
      </div>
      {error && <p className="error" onClick={() => setError('')}>{error}</p>}
      <div className="tabs">
        {[['today', 'اليوم'], ['bookings', 'كل المواعيد'], ['services', 'الخدمات'], ['staff', 'الفريق'],
          ['days', 'الإجازات'], ['stats', 'إحصائيات'], ['settings', 'الإعدادات']].map(([k, label]) => (
          <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>
        ))}
      </div>
      {tab === 'today' && <Today token={token} onError={setError} />}
      {tab === 'bookings' && <Bookings token={token} onError={setError} />}
      {tab === 'services' && <Services token={token} onError={setError} />}
      {tab === 'staff' && <Staff token={token} onError={setError} />}
      {tab === 'days' && <Days token={token} onError={setError} />}
      {tab === 'stats' && <Stats token={token} onError={setError} />}
      {tab === 'settings' && <Settings token={token} onError={setError} />}
    </div>
  );
}

function Login({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const r = await api.login(username, password);
      onLogin(r.token);
    } catch {
      setError('بيانات الدخول غير صحيحة');
    }
  }
  return (
    <div className="card">
      <h2>دخول الإدارة</h2>
      <form onSubmit={submit}>
        <label>اسم المستخدم
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </label>
        <label>كلمة السر
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary">دخول</button>
      </form>
    </div>
  );
}

function BookingRow({ b, onStatus }) {
  return (
    <tr>
      <td>{b.time}</td>
      <td>{b.customer_name}<br /><small dir="ltr">{b.customer_phone}</small></td>
      <td>{b.service_name}</td>
      <td>{b.staff_name}</td>
      <td><span className={`badge ${b.status}`}>{STATUS_AR[b.status]}</span></td>
      <td className="actions">
        {b.status === 'pending' && <button onClick={() => onStatus(b.id, 'confirmed')}>تأكيد</button>}
        {['pending', 'confirmed'].includes(b.status) && (
          <>
            <button onClick={() => onStatus(b.id, 'completed')}>تمت</button>
            <button onClick={() => onStatus(b.id, 'no_show')}>لم يحضر</button>
            <button className="danger" onClick={() => onStatus(b.id, 'cancelled')}>إلغاء</button>
          </>
        )}
      </td>
    </tr>
  );
}

function Today({ token, onError }) {
  const [data, setData] = useState(null);
  const load = () => api.summary(token).then(setData).catch((e) => onError(e.message));
  useEffect(() => { load(); }, []);
  if (!data) return <p>جاري التحميل…</p>;
  return (
    <>
      <p>مواعيد اليوم: <strong>{data.today.length}</strong> · القادمة إجمالاً: <strong>{data.upcoming}</strong></p>
      <table className="table">
        <thead><tr><th>الساعة</th><th>العميل</th><th>الخدمة</th><th>المختص</th><th>الحالة</th><th>إجراء</th></tr></thead>
        <tbody>
          {data.today.map((b) => (
            <BookingRow key={b.id} b={b} onStatus={async (id, status) => { await api.setStatus(token, id, status); load(); }} />
          ))}
          {data.today.length === 0 && <tr><td colSpan={6}>مفيش مواعيد النهاردة</td></tr>}
        </tbody>
      </table>
    </>
  );
}

function Bookings({ token, onError }) {
  const [date, setDate] = useState('');
  const [rows, setRows] = useState([]);
  const load = (d) => api.adminBookings(token, d).then(setRows).catch((e) => onError(e.message));
  useEffect(() => { load(''); }, []);
  return (
    <>
      <label>تصفية بتاريخ
        <input type="date" value={date} onChange={(e) => { setDate(e.target.value); load(e.target.value); }} />
      </label>
      <table className="table">
        <thead><tr><th>التاريخ</th><th>الساعة</th><th>العميل</th><th>الخدمة</th><th>الحالة</th><th></th></tr></thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.id}>
              <td>{b.date}</td><td>{b.time}</td>
              <td>{b.customer_name}<br /><small dir="ltr">{b.customer_phone}</small></td>
              <td>{b.service_name}<br /><small>{b.staff_name}</small></td>
              <td><span className={`badge ${b.status}`}>{STATUS_AR[b.status]}</span></td>
              <td className="actions">
                {b.status === 'pending' && <button onClick={async () => { await api.setStatus(token, b.id, 'confirmed'); load(date); }}>تأكيد</button>}
                {['pending', 'confirmed'].includes(b.status) && (
                  <button className="danger" onClick={async () => { await api.setStatus(token, b.id, 'cancelled'); load(date); }}>إلغاء</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Services({ token, onError }) {
  const [rows, setRows] = useState([]);
  const blank = { name: '', duration_min: 30, price: 0, active: true };
  const [draft, setDraft] = useState(blank);
  const load = () => api.adminServices(token).then(setRows).catch((e) => onError(e.message));
  useEffect(() => { load(); }, []);

  async function save(s) {
    try { await api.saveService(token, s); setDraft(blank); load(); }
    catch (e) { onError('تأكدي من البيانات'); }
  }

  return (
    <>
      <h3>إضافة خدمة</h3>
      <div className="inline-form">
        <input placeholder="اسم الخدمة" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        <input type="number" min="5" step="5" value={draft.duration_min} onChange={(e) => setDraft({ ...draft, duration_min: Number(e.target.value) })} />
        <input type="number" min="0" value={draft.price} onChange={(e) => setDraft({ ...draft, price: Number(e.target.value) })} />
        <button className="btn primary" onClick={() => save(draft)}>إضافة</button>
      </div>
      <table className="table">
        <thead><tr><th>الخدمة</th><th>المدة (دقيقة)</th><th>السعر</th><th>ظاهرة</th><th></th></tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id}>
              <td><input value={s.name} onChange={(e) => setRows(rows.map((x) => x.id === s.id ? { ...x, name: e.target.value } : x))} /></td>
              <td><input type="number" value={s.duration_min} onChange={(e) => setRows(rows.map((x) => x.id === s.id ? { ...x, duration_min: Number(e.target.value) } : x))} /></td>
              <td><input type="number" value={s.price} onChange={(e) => setRows(rows.map((x) => x.id === s.id ? { ...x, price: Number(e.target.value) } : x))} /></td>
              <td><input type="checkbox" checked={!!s.active} onChange={(e) => setRows(rows.map((x) => x.id === s.id ? { ...x, active: e.target.checked } : x))} /></td>
              <td><button onClick={() => save(s)}>حفظ</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Staff({ token, onError }) {
  const [rows, setRows] = useState([]);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const load = () => api.adminStaff(token).then(setRows).catch((e) => onError(e.message));
  useEffect(() => { load(); }, []);

  async function toggleDay(s, weekday) {
    const has = s.hours.find((h) => h.weekday === weekday);
    let hours;
    if (has) hours = s.hours.filter((h) => h.weekday !== weekday);
    else hours = [...s.hours, { weekday, start: '10:00', end: '21:00' }];
    await api.saveHours(token, s.id, hours.map((h) => ({ weekday: h.weekday, start: h.start || toHHMM(h.start_min), end: h.end || toHHMM(h.end_min) })));
    load();
  }

  return (
    <>
      <h3>إضافة عضو للفريق</h3>
      <div className="inline-form">
        <input placeholder="الاسم" value={name} onChange={(e) => setName(e.target.value)} />
        <input placeholder="الوظيفة" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="btn primary" onClick={async () => { await api.saveStaff(token, { name, title }); setName(''); setTitle(''); load(); }}>إضافة</button>
      </div>
      {rows.map((s) => (
        <div key={s.id} className="staff-card">
          <div className="inline-form">
            <input value={s.name} onChange={(e) => setRows(rows.map((x) => x.id === s.id ? { ...x, name: e.target.value } : x))} />
            <input value={s.title} onChange={(e) => setRows(rows.map((x) => x.id === s.id ? { ...x, title: e.target.value } : x))} />
            <label className="check"><input type="checkbox" checked={!!s.active}
              onChange={async (e) => { await api.saveStaff(token, { ...s, active: e.target.checked }); load(); }} /> ظاهر</label>
            <button onClick={async () => { await api.saveStaff(token, s); load(); }}>حفظ</button>
          </div>
          <div className="days-row">
            {DAYS.map((d, w) => {
              const on = s.hours.some((h) => h.weekday === w);
              return <button key={w} className={`day ${on ? 'on' : ''}`} onClick={() => toggleDay(s, w)}>{d}</button>;
            })}
          </div>
        </div>
      ))}
    </>
  );
}

function toHHMM(min) {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

function Days({ token, onError }) {
  const [rows, setRows] = useState([]);
  const [date, setDate] = useState('');
  const [reason, setReason] = useState('');
  const load = () => api.blockedDays(token).then(setRows).catch((e) => onError(e.message));
  useEffect(() => { load(); }, []);
  return (
    <>
      <h3>قفل يوم (إجازة / عطلة)</h3>
      <div className="inline-form">
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <input placeholder="السبب (اختياري)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className="btn primary" onClick={async () => { await api.addBlockedDay(token, date, reason); setDate(''); setReason(''); load(); }}>قفل اليوم</button>
      </div>
      <ul className="list">
        {rows.map((r) => (
          <li key={r.date}>{r.date} {r.reason && `· ${r.reason}`}
            <button className="danger" onClick={async () => { await api.removeBlockedDay(token, r.date); load(); }}>فتح</button>
          </li>
        ))}
      </ul>
    </>
  );
}

function Stats({ token, onError }) {
  const [data, setData] = useState(null);
  useEffect(() => { api.summary(token).then(setData).catch((e) => onError(e.message)); }, []);
  if (!data) return <p>جاري التحميل…</p>;
  const max = Math.max(1, ...data.last14.map((d) => d.n));
  return (
    <>
      <h3>آخر ١٤ يوم</h3>
      <div className="bars">
        {data.last14.map((d) => (
          <div key={d.date} className="bar-row">
            <span className="bar-label">{d.date.slice(5)}</span>
            <div className="bar" style={{ width: `${(d.n / max) * 100}%` }}>{d.n}</div>
            <span className="bar-rev">{Math.round(d.revenue || 0)} ج.م</span>
          </div>
        ))}
        {data.last14.length === 0 && <p>لسه مفيش حجوزات</p>}
      </div>
      <h3>حسب الحالة</h3>
      <ul className="list">
        {Object.entries(data.byStatus).map(([k, v]) => <li key={k}>{STATUS_AR[k] || k}: <strong>{v}</strong></li>)}
      </ul>
    </>
  );
}

function Settings({ token, onError }) {
  const [s, setS] = useState(null);
  const [pw, setPw] = useState({ current_password: '', new_password: '' });
  const [msg, setMsg] = useState('');
  useEffect(() => { api.settings(token).then(setS).catch((e) => onError(e.message)); }, []);
  if (!s) return <p>جاري التحميل…</p>;
  return (
    <>
      <h3>بيانات المكان</h3>
      <label>اسم المكان
        <input value={s.business_name} onChange={(e) => setS({ ...s, business_name: e.target.value })} />
      </label>
      <label>تليفون
        <input dir="ltr" value={s.business_phone} onChange={(e) => setS({ ...s, business_phone: e.target.value })} />
      </label>
      <label>واتساب (بكود الدولة، مثال 2010xxxxxxxx)
        <input dir="ltr" value={s.whatsapp} onChange={(e) => setS({ ...s, whatsapp: e.target.value })} />
      </label>
      <label>الفترة بين كل ميعاد والتاني (دقيقة)
        <input type="number" min="10" step="5" value={s.slot_step_min} onChange={(e) => setS({ ...s, slot_step_min: e.target.value })} />
      </label>
      <label>الحجز متاح لقدام كام يوم
        <input type="number" min="1" max="60" value={s.booking_window_days} onChange={(e) => setS({ ...s, booking_window_days: e.target.value })} />
      </label>
      <button className="btn primary" onClick={async () => { await api.saveSettings(token, s); setMsg('اتحفظت الإعدادات'); }}>حفظ</button>

      <h3>تغيير كلمة السر</h3>
      <label>كلمة السر الحالية
        <input type="password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />
      </label>
      <label>كلمة السر الجديدة (٨ حروف على الأقل)
        <input type="password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />
      </label>
      <button className="btn" onClick={async () => {
        try { await api.changePassword(token, pw.current_password, pw.new_password); setMsg('اتغيرت كلمة السر'); setPw({ current_password: '', new_password: '' }); }
        catch (e) { onError(e.code === 'weak_password' ? 'كلمة السر قصيرة' : 'كلمة السر الحالية غلط'); }
      }}>تغيير</button>
      {msg && <p className="ok">{msg}</p>}
    </>
  );
}
