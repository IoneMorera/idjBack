const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const supabase = require('../database');
const { uploadProfilePhoto, saveToDisk } = require('../utils/profilePhoto');
const { sendRegistrationEmail, sendPasswordResetEmail } = require('../services/emailService');
const { requestMeta, recordAuthLog } = require('../services/authLogs');

const RESET_TOKEN_EXPIRES = '1h';
const INVALID_RESET_LINK = 'El enlace no es válido o ha caducado. Solicita uno nuevo.';

function passwordFingerprint(passwordHash) {
  return crypto.createHash('sha256').update(String(passwordHash)).digest('hex').slice(0, 32);
}

function frontendBaseUrl() {
  const origins = (process.env.FRONTEND_URL || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim().replace(/\/$/, ''))
    .filter(Boolean);
  const publicOrigin = origins.find((origin) => origin.startsWith('https://'));
  return publicOrigin || origins[0] || 'http://localhost:5173';
}

const USER_SELECT = 'id, username, nombre, apellidos, email, telefono, foto, role, created_at';
const USER_SELECT_WITH_BGG = `${USER_SELECT}, bgg_username`;

function missingBggColumn(error) {
  const message = `${error?.message || ''} ${error?.details || ''}`;
  return /bgg_username/i.test(message) && /does not exist|schema cache|Could not find/i.test(message);
}

async function readUser(userId) {
  const withBgg = await supabase.from('users').select(USER_SELECT_WITH_BGG).eq('id', userId).single();
  if (!withBgg.error || !missingBggColumn(withBgg.error)) return withBgg;
  return supabase.from('users').select(USER_SELECT).eq('id', userId).single();
}

function generateToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, username: user.username },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN }
  );
}

exports.register = async (req, res) => {
  try {
    const { username, nombre, apellidos, email, telefono, password, passwordConfirm } = req.body;

    if (!username || !nombre || !apellidos || !email || !password || !passwordConfirm) {
      return res.status(400).json({ message: 'Todos los campos obligatorios deben estar completos' });
    }
    if (password !== passwordConfirm) {
      return res.status(400).json({ message: 'Las contraseñas no coinciden' });
    }
    if (password.length < 6) {
      return res.status(400).json({ message: 'La contraseña debe tener al menos 6 caracteres' });
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ message: 'El formato del correo electrónico no es válido' });
    }

    const { matches: existingByEmail, error: existingEmailError } = await findUsersByEmail(email, 'id');
    if (existingEmailError) throw existingEmailError;
    const { data: existingByUsername } = await supabase
      .from('users').select('id').eq('username', username).maybeSingle();

    if (existingByEmail.length || existingByUsername) {
      return res.status(409).json({ message: 'Ya existe un usuario con ese correo o nombre de usuario' });
    }

    const hashedPassword = bcrypt.hashSync(password, 10);

    const { data: newUser, error } = await supabase
      .from('users')
      .insert({ username, nombre, apellidos, email: email.trim(), telefono: telefono || null, password: hashedPassword, role: 'usuario' })
      .select(USER_SELECT)
      .single();

    if (error) throw error;

    try {
      await sendRegistrationEmail({
        username,
        nombre,
        apellidos,
        email,
        telefono,
        password,
      });
    } catch (emailError) {
      console.error('No se pudo enviar el correo de confirmación de registro:', emailError);
    }

    const token = generateToken(newUser);

    res.status(201).json({ message: 'Usuario registrado correctamente', user: newUser, token });
  } catch (error) {
    console.error('Error en registro:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

function escapeLike(value) {
  return String(value).replace(/[%_\\]/g, '\\$&');
}

async function findUsersByEmail(email, columns) {
  const trimmed = String(email || '').trim();
  if (!trimmed) return { matches: [], error: null };
  const { data, error } = await supabase
    .from('users')
    .select(columns)
    .ilike('email', escapeLike(trimmed))
    .limit(5);
  return { matches: data || [], error };
}

function exactServerError(responseMessage, cause) {
  if (!cause) return responseMessage;
  const parts = [cause.code, cause.message, cause.details, cause.hint]
    .map((part) => (part == null ? '' : String(part).trim()))
    .filter(Boolean);
  const internal = [...new Set(parts)].join(' — ');
  if (!internal || internal === responseMessage) return responseMessage;
  return `${responseMessage}\n${internal}`;
}

async function unknownEmailDetail(email) {
  const notes = [];
  if (email !== email.trim()) notes.push('El correo incluye espacios al inicio o al final.');
  const trimmed = email.trim();
  if (!trimmed) return notes.join(' ') || null;

  try {
    const escaped = trimmed.replace(/[%_\\]/g, '\\$&');
    const { data } = await supabase.from('users').select('email').ilike('email', escaped).maybeSingle();
    if (data && data.email !== email) {
      notes.push(`Hay una cuenta con el correo «${data.email}», distinto del escrito.`);
    }
  } catch (error) {
    console.error('No se pudo contrastar el correo del acceso:', error.message);
  }

  return notes.join(' ') || null;
}

exports.login = async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const meta = requestMeta(req);

  try {
    if (!email.trim() || !password) {
      const message = 'Correo y contraseña son obligatorios';
      await recordAuthLog({ ...meta, email, success: false, outcome: 'missing_fields', error: message });
      return res.status(400).json({ message });
    }

    const { matches, error } = await findUsersByEmail(email, '*');
    if (error) throw error;
    const trimmedEmail = email.trim();
    const user = matches.find((item) => item.email === trimmedEmail) || (matches.length === 1 ? matches[0] : null);
    if (matches.length > 1 && !user) {
      const message = 'Credenciales incorrectas';
      await recordAuthLog({
        ...meta,
        email,
        success: false,
        outcome: 'unknown_email',
        detail: 'Hay varias cuentas con ese correo en distinta capitalización.',
        error: message,
      });
      return res.status(401).json({ message });
    }
    if (!user) {
      const message = 'Credenciales incorrectas';
      await recordAuthLog({
        ...meta,
        email,
        success: false,
        outcome: 'unknown_email',
        detail: await unknownEmailDetail(email),
        error: message,
      });
      return res.status(401).json({ message });
    }

    const isPasswordValid = bcrypt.compareSync(password, user.password);
    if (!isPasswordValid) {
      const message = 'Credenciales incorrectas';
      await recordAuthLog({
        ...meta,
        email: user.email,
        userId: user.id,
        success: false,
        outcome: 'wrong_password',
        error: message,
      });
      return res.status(401).json({ message });
    }

    await recordAuthLog({
      ...meta,
      email: user.email,
      userId: user.id,
      success: true,
      outcome: 'success',
    });

    const token = generateToken(user);
    const { password: _, ...userWithoutPassword } = user;

    res.json({ message: 'Inicio de sesión exitoso', user: userWithoutPassword, token });
  } catch (error) {
    console.error('Error en login:', error);
    const message = 'Error interno del servidor';
    await recordAuthLog({
      ...meta,
      email,
      success: false,
      outcome: 'server_error',
      error: exactServerError(message, error),
    });
    res.status(500).json({ message });
  }
};

exports.forgotPassword = async (req, res) => {
  const genericMessage = 'Si hay una cuenta con ese correo, te hemos enviado un enlace para restablecer la contraseña. Revisa también la carpeta de spam.';
  try {
    const email = String(req.body?.email || '').trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({ message: 'El formato del correo electrónico no es válido' });
    }

    const escaped = email.replace(/[%_\\]/g, '\\$&');
    const { data: user, error } = await supabase
      .from('users')
      .select('id, email, nombre, password')
      .ilike('email', escaped)
      .maybeSingle();

    if (error) throw error;
    if (!user) return res.json({ message: genericMessage });

    const token = jwt.sign(
      { id: user.id, purpose: 'password-reset', fp: passwordFingerprint(user.password) },
      process.env.JWT_SECRET,
      { expiresIn: RESET_TOKEN_EXPIRES },
    );
    const resetUrl = `${frontendBaseUrl()}/restablecer-contrasena?token=${encodeURIComponent(token)}`;

    try {
      await sendPasswordResetEmail({
        email: user.email,
        nombre: user.nombre,
        resetUrl,
      });
    } catch (emailError) {
      console.error('No se pudo enviar el correo de recuperación:', emailError);
      return res.status(500).json({ message: 'No se pudo enviar el correo. Inténtalo de nuevo en unos minutos.' });
    }

    return res.json({ message: genericMessage });
  } catch (error) {
    console.error('Error al solicitar recuperación de contraseña:', error);
    return res.status(500).json({ message: 'Error interno del servidor' });
  }
};

exports.resetPassword = async (req, res) => {
  try {
    const { token, newPassword, newPasswordConfirm } = req.body;

    if (!token || !newPassword || !newPasswordConfirm) {
      return res.status(400).json({ message: 'Todos los campos son obligatorios' });
    }
    if (newPassword !== newPasswordConfirm) {
      return res.status(400).json({ message: 'Las contraseñas no coinciden' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ message: 'La contraseña debe tener al menos 6 caracteres' });
    }

    let payload;
    try {
      payload = jwt.verify(token, process.env.JWT_SECRET);
    } catch {
      return res.status(400).json({ message: INVALID_RESET_LINK });
    }

    if (payload.purpose !== 'password-reset' || !payload.id) {
      return res.status(400).json({ message: INVALID_RESET_LINK });
    }

    const { data: user, error } = await supabase
      .from('users')
      .select('id, password')
      .eq('id', payload.id)
      .maybeSingle();

    if (error) throw error;
    if (!user || payload.fp !== passwordFingerprint(user.password)) {
      return res.status(400).json({ message: INVALID_RESET_LINK });
    }

    const hashedPassword = bcrypt.hashSync(newPassword, 10);
    const { error: updateError } = await supabase
      .from('users')
      .update({ password: hashedPassword })
      .eq('id', user.id);

    if (updateError) throw updateError;

    return res.json({ message: 'Contraseña actualizada. Ya puedes iniciar sesión.' });
  } catch (error) {
    console.error('Error al restablecer contraseña:', error);
    return res.status(500).json({ message: 'Error interno del servidor' });
  }
};

exports.getProfile = async (req, res) => {
  try {
    const { data: user, error } = await readUser(req.user.id);

    if (error) throw error;
    if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });

    res.json({ user });
  } catch (error) {
    console.error('Error al obtener perfil:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

exports.updateProfile = async (req, res) => {
  try {
    const { nombre, apellidos, telefono, bgg_username: bggUsername } = req.body;
    const patch = { nombre, apellidos, telefono: telefono || null };

    if (bggUsername !== undefined) {
      const username = String(bggUsername || '').trim();
      if (username && !/^[A-Za-z0-9_-]{2,50}$/.test(username)) {
        return res.status(400).json({
          message: 'El usuario de BoardGameGeek solo puede tener letras, números, guiones y guion bajo',
        });
      }
      patch.bgg_username = username || null;
    }

    let result = await supabase
      .from('users')
      .update(patch)
      .eq('id', req.user.id)
      .select(USER_SELECT_WITH_BGG)
      .single();

    if (result.error && missingBggColumn(result.error)) {
      if (bggUsername !== undefined) {
        return res.status(500).json({ message: 'Falta aplicar la migración 006_rooms_games_snacks.sql en Supabase' });
      }
      result = await supabase
        .from('users')
        .update({ nombre, apellidos, telefono: telefono || null })
        .eq('id', req.user.id)
        .select(USER_SELECT)
        .single();
    }

    if (result.error) throw result.error;

    res.json({ message: 'Perfil actualizado correctamente', user: result.data });
  } catch (error) {
    console.error('Error al actualizar perfil:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword, newPasswordConfirm } = req.body;

    if (!currentPassword || !newPassword || !newPasswordConfirm) {
      return res.status(400).json({ message: 'Todos los campos son obligatorios' });
    }
    if (newPassword !== newPasswordConfirm) {
      return res.status(400).json({ message: 'Las contraseñas no coinciden' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ message: 'La contraseña debe tener al menos 6 caracteres' });
    }
    if (newPassword === currentPassword) {
      return res.status(400).json({ message: 'La nueva contraseña debe ser distinta de la actual' });
    }

    const { data: user, error } = await supabase
      .from('users')
      .select('id, password')
      .eq('id', req.user.id)
      .single();

    if (error) throw error;
    if (!user) return res.status(404).json({ message: 'Usuario no encontrado' });

    const isPasswordValid = bcrypt.compareSync(currentPassword, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({ message: 'La contraseña actual no es correcta' });
    }

    const hashedPassword = bcrypt.hashSync(newPassword, 10);
    const { error: updateError } = await supabase
      .from('users')
      .update({ password: hashedPassword })
      .eq('id', req.user.id);

    if (updateError) throw updateError;

    res.json({ message: 'Contraseña actualizada correctamente' });
  } catch (error) {
    console.error('Error al cambiar contraseña:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};

exports.updateProfilePhoto = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No se ha proporcionado una imagen' });
    }

    let photoPath;
    try {
      photoPath = await uploadProfilePhoto(req.user.id, req.file);
    } catch (storageError) {
      console.error('No se pudo subir la foto a Supabase Storage, se guarda en disco:', storageError);
      photoPath = saveToDisk(req.user.id, req.file);
    }

    const { data: updatedUser, error } = await supabase
      .from('users')
      .update({ foto: photoPath })
      .eq('id', req.user.id)
      .select(USER_SELECT)
      .single();

    if (error) throw error;

    res.json({ message: 'Foto actualizada correctamente', user: updatedUser });
  } catch (error) {
    console.error('Error al actualizar foto:', error);
    res.status(500).json({ message: 'Error interno del servidor' });
  }
};
