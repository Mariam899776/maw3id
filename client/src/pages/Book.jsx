import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';

const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

function fmtDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function Book({ business }) {
  const [services, setServices] = useState([]);
  const [staff, setStaff] = useState([]);
  const [service, setService] = useState(null);
  const [member, setMember] = useState(null);
  const [date, setDate] = useState(null);
  const [slots, setSlots] = useState(null);
  const [time, setTime] = useState(null);
  const [form, setForm] = useState({ name: '', phone: '', notes: '' });
  const [done, setDone] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.services().then(setServices).catch(() => setError('تعذر تحميل الخدمات'));
    api.staff().then(setStaff).catch(() => {});
  }, []);

  const dates = useMemo(() => {
    const n = business?.booking_window_days || 14;
    const out = [];
    const today = new Date();
    for (let i = 0; i <= n; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() + i);
      out.push(d);
    }
    return out;
  }, [business]);

  useEffect(() => {
    setTime(null);
    if (service && member && date) {
      setSlots(null);
      api.slots(member.id, service.id, date).then((r) => setSlots(r.slots)).catch(() => setSlots([]));
    }
  }, [service, member, date]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api.book({
        service_id: service.id, staff_id: member.id, date, time,
        name: form.name, phone: form.phone, notes: form.notes,
      });
      setDone(r);
    } catch (err) {
      setError(err.code === 'slot_taken' ? 'هذا الموعد اتحجز للتو، اختاري وقت تاني' : 'حصل خطأ، حاولي تاني');
      if (service && member && date) api.slots(member.id, service.id, date).then((r) => setSlots(r.slots));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    const waText = encodeURIComponent(`حجز جديد: ${done.code} - ${done.service} يوم ${done.date} الساعة ${done.time}`);
    return (
      <div className="card success">
        <h2>تم الحجز بنجاح ✅</h2>
        <p className="code">{done.code}</p>
        <p>احتفظي بكود الحجز ده، هتحتاجيه لو حبيتي تلغي أو تستعلمي.</p>
        <table className="details">
          <tbody>
            <tr><td>الخدمة</td><td>{done.service}</td></tr>
            <tr><td>مع</td><td>{done.staff}</td></tr>
            <tr><td>اليوم</td><td>{done.date}</td></tr>
            <tr><td>الساعة</td><td>{done.time}</td></tr>
            <tr><td>السعر</td><td>{done.price} ج.م</td></tr>
          </tbody>
        </table>
        {business?.whatsapp && (
          <a className="btn whatsapp" target="_blank" rel="noreferrer"
             href={`https://wa.me/${business.whatsapp}?text=${waText}`}>إرسال الحجز على واتساب المكان</a>
        )}
        <a className="btn" href="#/">حجز موعد آخر</a>
      </div>
    );
  }

  return (
    <div className="card">
      <h2>احجزي موعدك</h2>

      <h3>١. اختاري الخدمة</h3>
      <div className="grid">
        {services.map((s) => (
          <button key={s.id} className={`pick ${service?.id === s.id ? 'active' : ''}`}
                  onClick={() => { setService(s); setDate(null); setSlots(null); }}>
            <strong>{s.name}</strong>
            <span>{s.duration_min} دقيقة · {s.price} ج.م</span>
          </button>
        ))}
      </div>

      {service && (
        <>
          <h3>٢. اختاري المختص</h3>
          <div className="grid">
            {staff.map((s) => (
              <button key={s.id} className={`pick ${member?.id === s.id ? 'active' : ''}`}
                      onClick={() => { setMember(s); setDate(null); setSlots(null); }}>
                <strong>{s.name}</strong>
                <span>{s.title}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {service && member && (
        <>
          <h3>٣. اختاري اليوم</h3>
          <div className="dates">
            {dates.map((d) => {
              const ds = fmtDate(d);
              return (
                <button key={ds} className={`date ${date === ds ? 'active' : ''}`} onClick={() => setDate(ds)}>
                  <span>{DAYS[d.getDay()]}</span>
                  <strong>{d.getDate()}/{d.getMonth() + 1}</strong>
                </button>
              );
            })}
          </div>
        </>
      )}

      {service && member && date && (
        <>
          <h3>٤. اختاري الساعة</h3>
          {slots === null ? <p>جاري تحميل المواعيد…</p>
            : slots.length === 0 ? <p>مفيش مواعيد فاضلة في اليوم ده، جربي يوم تاني.</p>
            : (
              <div className="slots">
                {slots.map((t) => (
                  <button key={t} className={`slot ${time === t ? 'active' : ''}`} onClick={() => setTime(t)}>{t}</button>
                ))}
              </div>
            )}
        </>
      )}

      {time && (
        <form onSubmit={submit}>
          <h3>٥. بياناتك</h3>
          <label>الاسم
            <input required minLength={2} value={form.name}
                   onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="اسمك" />
          </label>
          <label>رقم الموبايل
            <input required dir="ltr" value={form.phone}
                   onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="01xxxxxxxxx" />
          </label>
          <label>ملاحظات (اختياري)
            <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary" disabled={busy}>{busy ? 'جاري الحجز…' : 'تأكيد الحجز'}</button>
        </form>
      )}
    </div>
  );
}
