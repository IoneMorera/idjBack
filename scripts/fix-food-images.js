/**
 * Rellena image_url de los platos sin imagen o con imagen rota, buscándolos
 * por nombre en el catálogo actual de NoCocinoMás.
 *
 * Uso: node scripts/fix-food-images.js          (simulación)
 *      node scripts/fix-food-images.js --apply  (guarda cambios)
 */
require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const { fetchAllDishes, normalizeName, extractIdFromUrl } = require('../src/services/nococinomasCatalog');

const apply = process.argv.includes('--apply');
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);

async function isBroken(url, cache) {
  if (!url) return true;
  if (!cache.has(url)) {
    try {
      const res = await fetch(url, { method: 'HEAD' });
      cache.set(url, !res.ok || !(res.headers.get('content-type') || '').startsWith('image/'));
    } catch {
      cache.set(url, true);
    }
  }
  return cache.get(url);
}

(async () => {
  const { data: dishes, error } = await supabase
    .from('event_food_dishes')
    .select('id, event_id, name, image_url, external_url');
  if (error) throw error;

  const checked = new Map();
  const broken = [];
  for (const dish of dishes) {
    if (await isBroken(dish.image_url, checked)) broken.push(dish);
  }
  console.log(`Platos con imagen ausente o rota: ${broken.length} de ${dishes.length}`);
  if (broken.length === 0) return;

  const catalog = await fetchAllDishes((p) => process.stdout.write(`\r${p.message}`.padEnd(80)));
  console.log();
  const imageByName = new Map();
  const imageById = new Map();
  for (const item of catalog) {
    if (!item.image_url) continue;
    imageByName.set(normalizeName(item.name), item.image_url);
    if (item.external_id) imageById.set(item.external_id, item.image_url);
  }

  let fixed = 0;
  const missing = [];
  for (const dish of broken) {
    const baseName = normalizeName(dish.name).replace(/\s*(\+\s*grandes?|grandes?|familiar|\(100%\))\s*$/i, '');
    const productId = dish.external_url?.startsWith('http') ? extractIdFromUrl(dish.external_url) : null;
    const image = (productId && imageById.get(productId))
      || imageByName.get(normalizeName(dish.name))
      || imageByName.get(baseName);
    if (!image) {
      missing.push(`[evento ${dish.event_id}] ${dish.name}`);
      continue;
    }
    if (apply) {
      const { error: updateError } = await supabase
        .from('event_food_dishes')
        .update({ image_url: image })
        .eq('id', dish.id);
      if (updateError) throw updateError;
    }
    fixed++;
  }

  console.log(`${apply ? 'Actualizados' : 'Se actualizarían'}: ${fixed}`);
  console.log(`Sin coincidencia en el catálogo actual: ${missing.length}`);
  missing.forEach((line) => console.log(`  - ${line}`));
  if (!apply) console.log('\nEjecuta con --apply para guardar los cambios.');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
