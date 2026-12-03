import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

const WELCOME = {
  role: 'assistant',
  content: 'أهلا بيكي 👋 أنا مساعد الحجز. اكتبيلي اللي محتاجاه، مثلا «عايزة كشف بكرة بعد العصر».',
  chips: ['كشف عام', 'تنظيف وتلميع الأسنان', 'حشو أسنان'],
};

export default function Assistant() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState([WELCOME]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef(null);

  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs, open, busy]);

  async function send(content) {
    const value = content.trim();
    if (!value || busy) return;
    const next = [...msgs.map(({ role, content: c }) => ({ role, content: c })), { role: 'user', content: value }];
    setMsgs((m) => [...m.map((x) => ({ ...x, chips: undefined })), { role: 'user', content: value }]);
    setText('');
    setBusy(true);
    try {
      const r = await api.assistant(next.filter((m) => m !== WELCOME));
      setMsgs((m) => [...m, { role: 'assistant', content: r.reply, chips: r.chips, booking: r.booking }]);
    } catch {
      setMsgs((m) => [...m, { role: 'assistant', content: 'حصلت مشكلة في الاتصال. جربي تاني.' }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!open && (
        <button className="ai-fab" onClick={() => setOpen(true)} aria-label="مساعد الحجز">
          <span className="ai-spark">✦</span> مساعد الحجز
        </button>
      )}
      {open && (
        <div className="ai-panel" role="dialog" aria-label="مساعد الحجز">
          <div className="ai-head">
            <span><span className="ai-spark">✦</span> مساعد الحجز الذكي</span>
            <button onClick={() => setOpen(false)} aria-label="إغلاق">×</button>
          </div>
          <div className="ai-body">
            {msgs.map((m, i) => (
              <div key={i} className={`ai-msg ${m.role}`}>
                <div className="ai-bubble">{m.content}</div>
                {m.booking && (
                  <div className="ai-booking">
                    <div className="ai-code">{m.booking.code}</div>
                    <div>{m.booking.service} · {m.booking.date} · {m.booking.time}</div>
                  </div>
                )}
                {m.chips && (
                  <div className="ai-chips">
                    {m.chips.map((c) => <button key={c} onClick={() => send(c)}>{c}</button>)}
                  </div>
                )}
              </div>
            ))}
            {busy && <div className="ai-msg assistant"><div className="ai-bubble typing">…</div></div>}
            <div ref={end} />
          </div>
          <form className="ai-form" onSubmit={(e) => { e.preventDefault(); send(text); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="اكتبي رسالتك…" maxLength={400} />
            <button className="btn primary" disabled={busy || !text.trim()}>إرسال</button>
          </form>
        </div>
      )}
    </>
  );
}
