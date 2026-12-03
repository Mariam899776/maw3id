import React, { useState } from 'react';
import { api } from '../api.js';

const STATUS_AR = {
  pending: 'في انتظار التأكيد',
  confirmed: 'مؤكد',
  completed: 'تمت الزيارة',
  cancelled: 'ملغي',
  no_show: 'لم يحضر',
};

export default function Manage() {
  const [code, setCode] = useState('');
  const [phone, setPhone] = useState('');
  const [booking, setBooking] = useState(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  async function lookup(e) {
    e.preventDefault();
    setError(''); setMsg(''); setBooking(null);
    try {
      setBooking(await api.lookup(code, phone));
    } catch {
      setError('مفيش حجز بالكود ورقم الموبايل ده');
    }
  }

  async function cancel() {
    setError(''); setMsg('');
    try {
      await api.cancel(code, phone);
      setMsg('اتلغى الحجز بنجاح');
      setBooking(await api.lookup(code, phone));
    } catch (err) {
      setError(err.code === 'past_booking' ? 'مينفعش إلغاء حجز قديم' : 'حصل خطأ، حاولي تاني');
    }
  }

  return (
    <div className="card">
      <h2>إدارة حجزي</h2>
      <form onSubmit={lookup}>
        <label>كود الحجز
          <input required dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} placeholder="MW-XXXXXX" />
        </label>
        <label>رقم الموبايل
          <input required dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01xxxxxxxxx" />
        </label>
        <button className="btn primary">استعلام</button>
      </form>
      {error && <p className="error">{error}</p>}
      {msg && <p className="ok">{msg}</p>}
      {booking && (
        <div className="result">
          <table className="details">
            <tbody>
              <tr><td>الحالة</td><td>{STATUS_AR[booking.status] || booking.status}</td></tr>
              <tr><td>الخدمة</td><td>{booking.service}</td></tr>
              <tr><td>مع</td><td>{booking.staff}</td></tr>
              <tr><td>اليوم</td><td>{booking.date}</td></tr>
              <tr><td>الساعة</td><td>{booking.time}</td></tr>
              <tr><td>الاسم</td><td>{booking.customer_name}</td></tr>
            </tbody>
          </table>
          {['pending', 'confirmed'].includes(booking.status) && (
            <button className="btn danger" onClick={cancel}>إلغاء الحجز</button>
          )}
        </div>
      )}
    </div>
  );
}
