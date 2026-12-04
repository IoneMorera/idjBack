const supabase = require('../database');
const { isMissingSchema } = require('../utils/schema');

const MISSING_TABLE = 'Falta aplicar la migración 018_auth_logs.sql en Supabase';

exports.listLogs = async (req, res) => {
  try {
    const email = String(req.query.email || '').trim();
    const result = String(req.query.result || 'all');

    let query = supabase
      .from('auth_logs')
      .select('id, email, user_id, success, outcome, detail, error, ip, user_agent, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .limit(200);

    if (email) {
      const escaped = email.replace(/[%_\\]/g, '\\$&');
      query = query.ilike('email', `%${escaped}%`);
    }
    if (result === 'ok') query = query.eq('success', true);
    if (result === 'error') query = query.eq('success', false);

    const { data, error, count } = await query;
    if (error) throw error;

    res.json({ logs: data || [], total: count ?? (data || []).length });
  } catch (error) {
    if (isMissingSchema(error)) return res.status(503).json({ message: MISSING_TABLE });
    console.error('Error al listar los accesos:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};
