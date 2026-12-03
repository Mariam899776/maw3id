import { Router } from 'express';
import { all, one, getSetting } from './db.js';
import { todayStr, localNow, weekdayOf, toHHMM, addDays, WEEKDAY_NAMES } from './slots.js';
import { createBooking, slotsFor } from './routes-public.js';
import { rateLimit } from './auth.js';

// Booking assistant. Two engines behind one endpoint:
//  1. Gemini (free tier) with function calling, used when GEMINI_API_KEY is set.
//  2. A rule-based Arabic parser, used otherwise (and as a fallback if the LLM call fails).
// Both only act through the same slot/booking functions the website uses,
// so the assistant can never double-book or break a rule.

const h = (fn) => (req, res, next) => fn(req, res, next).catch(next);

export function assistantRoutes(db) {
  const r = Router();
  const limiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 40 });

  r.get('/status', (req, res) => res.json({ ai: Boolean(process.env.GEMINI_API_KEY) }));

  r.post('/', limiter, h(async (req, res) => {
    const raw = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const messages = raw.slice(-16)
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, content: m.content.slice(0, 500) }));
    if (!messages.length || messages[messages.length - 1].role !== 'user') {
      return res.status(400).json({ error: 'bad_messages' });
    }
    const ctx = await loadContext(db);
    if (process.env.GEMINI_API_KEY) {
      try {
        return res.json({ ...(await runGemini(db, ctx, messages)), engine: 'ai' });
      } catch (e) {
        console.error('assistant llm failed, using rules:', e.message);
      }
    }
    res.json({ ...(await runRules(db, ctx, messages)), engine: 'rules' });
  }));

  return r;
}

async function loadContext(db) {
  const services = await all(db, 'SELECT id, name, duration_min, price FROM services WHERE active=1 ORDER BY id');
  const staff = await all(db, 'SELECT id, name FROM staff WHERE active=1 ORDER BY id');
  const windowDays = Number(await getSetting(db, 'booking_window_days', '14'));
  const bizName = await getSetting(db, 'business_name', 'العيادة');
  const today = todayStr(localNow());
  return { services, staff, windowDays, bizName, today, maxDate: addDays(today, windowDays) };
}

// Free slots across all staff for a service/date.
async function freeSlots(db, ctx, serviceId, date) {
  const service = ctx.services.find((s) => s.id === Number(serviceId));
  if (!service) return { error: 'service_not_found' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || date < ctx.today || date > ctx.maxDate) return { error: 'date_out_of_range' };
  if (await one(db, 'SELECT 1 FROM blocked_days WHERE date=$1', [date])) return { date, blocked: true, options: [] };
  const options = [];
  for (const st of ctx.staff) {
    const slots = (await slotsFor(db, st.id, service, date)).map(toHHMM);
    if (slots.length) options.push({ staff_id: st.id, staff_name: st.name, slots });
  }
  return { date, options };
}

// ---------------------------------------------------------------- Gemini

const TOOLS = [{
  functionDeclarations: [
    {
      name: 'get_free_slots',
      description: 'Get free appointment times for a service on a date, per staff member.',
      parameters: {
        type: 'OBJECT',
        properties: { service_id: { type: 'INTEGER' }, date: { type: 'STRING', description: 'YYYY-MM-DD' } },
        required: ['service_id', 'date'],
      },
    },
    {
      name: 'create_booking',
      description: 'Book the appointment. Call only after the customer confirmed service, date, time, name and phone.',
      parameters: {
        type: 'OBJECT',
        properties: {
          service_id: { type: 'INTEGER' }, staff_id: { type: 'INTEGER' },
          date: { type: 'STRING' }, time: { type: 'STRING', description: 'HH:MM 24h' },
          name: { type: 'STRING' }, phone: { type: 'STRING' },
        },
        required: ['service_id', 'staff_id', 'date', 'time', 'name', 'phone'],
      },
    },
  ],
}];

async function runGemini(db, ctx, messages) {
  const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const todayName = WEEKDAY_NAMES[weekdayOf(ctx.today)];
  const system = `أنت مساعد حجز مواعيد لـ"${ctx.bizName}". اتكلم بالعربي المصري بأسلوب ودود ومختصر.
اليوم ${todayName} ${ctx.today} (بتوقيت القاهرة). الحجز متاح لحد ${ctx.maxDate} فقط.
الخدمات: ${JSON.stringify(ctx.services)}
المختصين: ${JSON.stringify(ctx.staff)}
القواعد: استخدم get_free_slots قبل ما تقترح أي ميعاد ولا تخترع مواعيد. اسأل عن اللي ناقص (الخدمة، اليوم، الوقت، الاسم، رقم الموبايل) واحدة واحدة.
لما العميل يأكد كل البيانات استخدم create_booking، وبعدها اذكر كود الحجز. ماتحجزش من غير اسم ورقم موبايل. ماتجاوبش في أي موضوع خارج الحجز والخدمات والأسعار.`;

  const contents = messages.map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.content }] }));
  let booking = null;

  for (let i = 0; i < 6; i++) {
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents,
        tools: TOOLS,
        generationConfig: { temperature: 0.3, maxOutputTokens: 800 },
      }),
    });
    if (!resp.ok) throw new Error(`gemini_${resp.status}`);
    const data = await resp.json();
    const parts = data.candidates?.[0]?.content?.parts || [];
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length) {
      const reply = parts.map((p) => p.text || '').join('').trim();
      if (!reply) throw new Error('empty_reply');
      return { reply, booking };
    }
    contents.push({ role: 'model', parts });
    const results = [];
    for (const { functionCall: fc } of calls) {
      let out;
      try {
        if (fc.name === 'get_free_slots') {
          out = await freeSlots(db, ctx, fc.args?.service_id, fc.args?.date);
        } else if (fc.name === 'create_booking') {
          const a = fc.args || {};
          if (a.date < ctx.today || a.date > ctx.maxDate) out = { error: 'date_out_of_range' };
          else {
            booking = await createBooking(db, a);
            out = { ok: true, ...booking };
          }
        } else out = { error: 'unknown_tool' };
      } catch (e) {
        out = { error: e.code || 'failed' };
      }
      results.push({ functionResponse: { name: fc.name, response: { result: out } } });
    }
    contents.push({ role: 'user', parts: results });
  }
  throw new Error('too_many_steps');
}

// ---------------------------------------------------------------- Rules (no key needed)

function norm(s) {
  return String(s)
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .toLowerCase();
}

const SERVICE_HINTS = [
  { re: /تنظيف|تلميع|جير/, match: /تنظيف|تلميع/ },
  { re: /حشو|تسوس|عصب/, match: /حشو/ },
  { re: /تقويم|متابعه/, match: /تقويم|متابعه/ },
  { re: /كشف|استشار/, match: /كشف/ },
];

function pickService(ctx, text) {
  const t = norm(text);
  for (const hint of SERVICE_HINTS) {
    if (hint.re.test(t)) {
      const s = ctx.services.find((x) => hint.match.test(norm(x.name)));
      if (s) return s;
    }
  }
  return ctx.services.find((s) => norm(s.name).split(/\s+/).some((w) => w.length > 3 && t.includes(w))) || null;
}

const WD_RES = [/احد/, /اثنين|اتنين/, /ثلاثاء|تلات/, /اربعاء|اربع/, /خميس/, /جمعه/, /سبت/];

function pickDate(ctx, text) {
  const t = norm(text);
  const iso = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  const dm = t.match(/\b(\d{1,2})\s*[/-]\s*(\d{1,2})\b/);
  if (dm) return `${ctx.today.slice(0, 4)}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}`;
  if (/بعد (بكره|بكرا|غد)/.test(t)) return addDays(ctx.today, 2);
  if (/بكره|بكرا|غدا/.test(t)) return addDays(ctx.today, 1);
  if (/النهارده|النهاردا|اليوم|انهارده/.test(t)) return ctx.today;
  for (let i = 0; i < 7; i++) {
    if (WD_RES[i].test(t)) return addDays(ctx.today, ((i - weekdayOf(ctx.today)) + 7) % 7 || 7);
  }
  return null;
}

// Returns {exact: 'HH:MM'|null, range: [fromMin, toMin]|null}
function pickTime(text) {
  const t = norm(text);
  const pm = /مساء|عصر|مغرب|بليل|(^|\s)م(\s|$)/.test(t);
  const am = /صباح|صبح|(^|\s)ص(\s|$)/.test(t);
  const to24 = (hh) => {
    let x = hh;
    if (x < 12) { if (pm) x += 12; else if (!am && x >= 1 && x <= 7) x += 12; }
    return x;
  };
  const colon = t.match(/\b(\d{1,2}):(\d{2})\b/);
  if (colon) {
    const hh = Number(colon[1]);
    return { exact: `${String(hh <= 12 ? to24(hh) : hh).padStart(2, '0')}:${colon[2]}`, range: null };
  }
  const hr = t.match(/(?:الساعه|ساعه)\s*(\d{1,2})(?!\d)/) || t.match(/\b(\d{1,2})\s*(?:ص|م|صباحا|مساء|العصر|المغرب)(\s|$)/);
  if (hr && Number(hr[1]) <= 12) return { exact: `${String(to24(Number(hr[1]))).padStart(2, '0')}:00`, range: null };
  if (/بعد العصر|العصر/.test(t)) return { exact: null, range: [15 * 60, 18 * 60] };
  if (/المغرب|بليل|الليل|مساء/.test(t)) return { exact: null, range: [17 * 60, 22 * 60] };
  if (/الظهر|ظهر/.test(t)) return { exact: null, range: [12 * 60, 15 * 60] };
  if (/الصبح|صباح/.test(t)) return { exact: null, range: [0, 12 * 60] };
  return null;
}

const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

function pickPhone(text) {
  const m = norm(text).replace(/[\s-]/g, '').match(/\+?\d{10,15}/);
  return m ? m[0] : null;
}

function fmtTime(hhmm) {
  const hh = Number(hhmm.slice(0, 2));
  return `${hh % 12 === 0 ? 12 : hh % 12}:${hhmm.slice(3)} ${hh >= 12 ? 'م' : 'ص'}`;
}

const fmtDay = (date) => `${WEEKDAY_NAMES[weekdayOf(date)]} ${date}`;

async function runRules(db, ctx, messages) {
  const users = messages.filter((m) => m.role === 'user').map((m) => m.content);
  const last = users[users.length - 1];
  const assistantAsked = [...messages].reverse().find((m) => m.role === 'assistant')?.content || '';

  // newest mention wins for each piece of information
  const newest = (fn) => { for (let i = users.length - 1; i >= 0; i--) { const v = fn(users[i]); if (v) return v; } return null; };
  const service = newest((t) => pickService(ctx, t));
  const date = newest((t) => pickDate(ctx, t));
  const time = newest(pickTime);
  const phone = newest(pickPhone);
  let name = newest((t) => {
    const m = t.match(/(?:اسمي|اسمى|الاسم)\s*[:\-]?\s*([^\d\n,،.؟?]{2,40})/);
    return m ? m[1].trim() : null;
  });
  if (!name && /اسم/.test(assistantAsked) && !/\d/.test(last) && last.trim().split(/\s+/).length <= 4) {
    name = last.trim();
  }

  if (!service && !date && !time) {
    return {
      reply: `أهلا بيكي في ${ctx.bizName} 👋 أنا مساعد الحجز. اكتبيلي اللي محتاجاه، مثلا «عايزة كشف بكرة بعد العصر»، أو اختاري خدمة:`,
      chips: ctx.services.map((s) => s.name),
    };
  }
  if (!service) {
    return { reply: 'تحبي تحجزي أنهي خدمة؟', chips: ctx.services.map((s) => s.name) };
  }
  if (!date) {
    return { reply: `تمام، ${service.name}. تحبي أنهي يوم؟`, chips: ['النهارده', 'بكرة', 'بعد بكرة'] };
  }
  if (date < ctx.today || date > ctx.maxDate) {
    return { reply: `الحجز متاح من النهارده لحد ${fmtDay(ctx.maxDate)}. ممكن تختاري يوم تاني؟`, chips: ['بكرة', 'بعد بكرة'] };
  }

  const free = await freeSlots(db, ctx, service.id, date);
  if (free.blocked || !free.options.length) {
    return { reply: `للأسف مفيش مواعيد فاضية يوم ${fmtDay(date)}. جربي يوم تاني؟`, chips: ['بكرة', 'بعد بكرة'] };
  }

  const flat = free.options.flatMap((o) => o.slots.map((s) => ({ staff_id: o.staff_id, staff_name: o.staff_name, time: s })));
  const uniqueTimes = [...new Set(flat.map((f) => f.time))].sort();

  const chosen = time?.exact ? flat.find((f) => f.time === time.exact) : null;
  if (!chosen) {
    let pool = uniqueTimes;
    let lead = `المواعيد الفاضية يوم ${fmtDay(date)}:`;
    if (time?.exact) lead = `الساعة ${fmtTime(time.exact)} مش متاحة يوم ${fmtDay(date)}. أقرب مواعيد:`;
    else if (time?.range) {
      const inRange = uniqueTimes.filter((t) => toMin(t) >= time.range[0] && toMin(t) < time.range[1]);
      if (inRange.length) pool = inRange;
      else lead = `مفيش مواعيد في الوقت ده يوم ${fmtDay(date)}. المتاح:`;
    }
    return { reply: `${lead}\nاختاري الساعة اللي تناسبك:`, chips: pool.slice(0, 6).map(fmtTime) };
  }

  const missing = [];
  if (!name) missing.push('اسمك');
  if (!phone) missing.push('رقم موبايلك');
  if (missing.length) {
    return {
      reply: `تمام: ${service.name}، ${fmtDay(date)} الساعة ${fmtTime(chosen.time)} مع ${chosen.staff_name}.\nمحتاجة ${missing.join(' و')} عشان أأكد الحجز.${!name ? '\nاكتبي «اسمي ...»' : ''}`,
    };
  }

  try {
    const booking = await createBooking(db, {
      service_id: service.id, staff_id: chosen.staff_id, date, time: chosen.time, name, phone,
    });
    return {
      reply: `تم الحجز ✅ كود الحجز: ${booking.code}\n${booking.service} مع ${booking.staff}، ${fmtDay(date)} الساعة ${fmtTime(chosen.time)}.\nاحتفظي بالكود عشان تقدري تلغي أو تستعلمي من «إدارة حجزي».`,
      booking,
    };
  } catch (e) {
    if (e.code === 'slot_taken') return { reply: 'الميعاد ده اتحجز لسه حالا. اختاري ساعة تانية:', chips: uniqueTimes.slice(0, 6).map(fmtTime) };
    if (e.code === 'bad_phone') return { reply: 'رقم الموبايل شكله مش مظبوط. ممكن تكتبيه تاني (أرقام بس)؟' };
    if (e.code === 'bad_name') return { reply: 'ممكن تكتبي اسمك بالكامل؟ «اسمي ...»' };
    return { reply: 'حصلت مشكلة وأنا بحجز. جربي من صفحة الحجز العادية.' };
  }
}
