const base = '/api';

async function req(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'request_failed'), { code: data.error });
  return data;
}

export const api = {
  business: () => req('/business'),
  services: () => req('/services'),
  staff: () => req('/staff'),
  slots: (staffId, serviceId, date) => req(`/slots?staff_id=${staffId}&service_id=${serviceId}&date=${date}`),
  book: (payload) => req('/bookings', { method: 'POST', body: payload }),
  lookup: (code, phone) => req('/bookings/lookup', { method: 'POST', body: { code, phone } }),
  cancel: (code, phone) => req('/bookings/cancel', { method: 'POST', body: { code, phone } }),

  assistant: (messages) => req('/assistant', { method: 'POST', body: { messages } }),

  login: (username, password) => req('/admin/login', { method: 'POST', body: { username, password } }),
  summary: (t) => req('/admin/summary', { token: t }),
  adminBookings: (t, date) => req(`/admin/bookings${date ? `?date=${date}` : ''}`, { token: t }),
  setStatus: (t, id, status) => req(`/admin/bookings/${id}`, { method: 'PATCH', body: { status }, token: t }),
  adminServices: (t) => req('/admin/services', { token: t }),
  saveService: (t, svc) => svc.id
    ? req(`/admin/services/${svc.id}`, { method: 'PUT', body: svc, token: t })
    : req('/admin/services', { method: 'POST', body: svc, token: t }),
  adminStaff: (t) => req('/admin/staff', { token: t }),
  saveStaff: (t, s) => s.id
    ? req(`/admin/staff/${s.id}`, { method: 'PUT', body: s, token: t })
    : req('/admin/staff', { method: 'POST', body: s, token: t }),
  saveHours: (t, id, hours) => req(`/admin/staff/${id}/hours`, { method: 'PUT', body: { hours }, token: t }),
  blockedDays: (t) => req('/admin/blocked-days', { token: t }),
  addBlockedDay: (t, date, reason) => req('/admin/blocked-days', { method: 'POST', body: { date, reason }, token: t }),
  removeBlockedDay: (t, date) => req(`/admin/blocked-days/${date}`, { method: 'DELETE', token: t }),
  settings: (t) => req('/admin/settings', { token: t }),
  saveSettings: (t, s) => req('/admin/settings', { method: 'PUT', body: s, token: t }),
  changePassword: (t, current_password, new_password) =>
    req('/admin/change-password', { method: 'POST', body: { current_password, new_password }, token: t }),
};
