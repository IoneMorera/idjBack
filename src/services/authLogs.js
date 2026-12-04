const supabase = require('../database');

function requestMeta(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const fromForwarded = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '';
  const ip = fromForwarded || req.socket?.remoteAddress || '';
  return {
    ip: String(ip).slice(0, 80) || null,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 500) || null,
  };
}

async function recordAuthLog({ email, userId, success, outcome, detail, error: serverError, ip, userAgent }) {
  try {
    const { error } = await supabase.from('auth_logs').insert({
      email: String(email || '').slice(0, 320),
      user_id: userId || null,
      success: Boolean(success),
      outcome,
      detail: detail ? String(detail).slice(0, 500) : null,
      error: serverError ? String(serverError).slice(0, 1000) : null,
      ip: ip || null,
      user_agent: userAgent || null,
    });
    if (error) console.error('No se pudo registrar el acceso:', error.message);
  } catch (error) {
    console.error('No se pudo registrar el acceso:', error.message);
  }
}

module.exports = { requestMeta, recordAuthLog };
