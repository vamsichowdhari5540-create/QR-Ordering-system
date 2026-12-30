const pool = require('../config/db');
const { TODAY } = require('../utils/businessDay');

async function getCategories() {
  const [rows] = await pool.query(
    'SELECT id, name, displayOrder FROM categories WHERE active = TRUE ORDER BY displayOrder, name'
  );
  return rows;
}

// Reads dishes with their sizes and options as one question to the database,
// because every guest's phone loads the whole menu and each question is a round
// trip. Categories come back too, for the callers that want the full menu.
async function loadMenu({ categoryId = null, onlyAvailable = false } = {}) {
  const [[menu]] = await pool.query(
    `SELECT
       (SELECT json_agg(c) FROM (
          SELECT id, name, displayOrder FROM categories
          WHERE active = TRUE ORDER BY displayOrder, name) c) AS categories,
       (SELECT json_agg(i) FROM (
          SELECT id, categoryId, name, description, basePrice, image, displayOrder,
                 (outOfStockDate IS NULL OR outOfStockDate <> ${TODAY}) AS available
          FROM items
          WHERE active = TRUE AND (:categoryId::int IS NULL OR categoryId = :categoryId::int)
          ORDER BY displayOrder, name) i) AS items,
       (SELECT json_agg(v) FROM (
          SELECT id, itemId, name, priceModifier FROM item_variants
          WHERE active = TRUE ORDER BY displayOrder) v) AS variants,
       (SELECT json_agg(m) FROM (
          SELECT id, itemId, name, type, priceModifier FROM item_modifiers
          WHERE active = TRUE ORDER BY displayOrder) m) AS modifiers,
       (SELECT json_agg(o) FROM (
          SELECT id, modifierId, name, priceModifier FROM modifier_options
          ORDER BY displayOrder) o) AS options`,
    { categoryId }
  );
  const [variants, modifiers, options] = [menu.variants, menu.modifiers, menu.options].map((r) => r || []);
  const items = (menu.items || [])
    .filter((item) => item.available || !onlyAvailable)
    .map((item) => ({
      ...item,
      variants: variants.filter((v) => v.itemId === item.id),
      modifiers: modifiers
        .filter((m) => m.itemId === item.id)
        .map((m) => ({ ...m, options: options.filter((o) => o.modifierId === m.id) })),
    }));
  return { categories: menu.categories || [], items };
}

async function getItemsByCategory(categoryId, { onlyAvailable = false } = {}) {
  return (await loadMenu({ categoryId, onlyAvailable })).items;
}

async function getFullMenu(options) {
  const { categories, items } = await loadMenu(options);
  return categories.map((c) => ({ ...c, items: items.filter((i) => i.categoryId === c.id) }));
}

async function getItemsByIds(itemIds, conn = pool) {
  const [rows] = await conn.query(
    `SELECT i.id, i.name, i.basePrice,
            (i.active AND c.active
             AND (i.outOfStockDate IS NULL OR i.outOfStockDate <> ${TODAY})) AS available,
            EXISTS (SELECT 1 FROM item_variants v WHERE v.itemId = i.id AND v.active) AS hasVariants
     FROM items i JOIN categories c ON c.id = i.categoryId
     WHERE i.id IN (:itemIds)`,
    { itemIds }
  );
  return rows;
}

// Every option a guest can pick for these dishes, with the group it belongs to.
async function getOptionsForItems(itemIds, conn = pool) {
  if (itemIds.length === 0) return [];
  const [rows] = await conn.query(
    `SELECT o.name, o.priceModifier, m.itemId, m.id AS modifierId, m.name AS groupName, m.type
     FROM item_modifiers m JOIN modifier_options o ON o.modifierId = m.id
     WHERE m.itemId IN (:itemIds) AND m.active = TRUE
     ORDER BY m.displayOrder, o.displayOrder`,
    { itemIds }
  );
  return rows;
}

async function getVariantsByIds(variantIds, conn = pool) {
  if (variantIds.length === 0) return [];
  const [rows] = await conn.query(
    'SELECT id, itemId, name, priceModifier FROM item_variants WHERE id IN (:variantIds) AND active = TRUE',
    { variantIds }
  );
  return rows;
}

// available=false marks the item out of stock for today only — the flag clears itself
// automatically the next calendar day, no scheduled job required.
async function setItemAvailability(itemId, available) {
  const sql = available
    ? 'UPDATE items SET outOfStockDate = NULL WHERE id = :itemId'
    : `UPDATE items SET outOfStockDate = ${TODAY} WHERE id = :itemId`;
  await pool.query(sql, { itemId });
  const [rows] = await pool.query(
    `SELECT id, name, (outOfStockDate IS NULL OR outOfStockDate <> ${TODAY}) AS available
     FROM items WHERE id = :itemId`,
    { itemId }
  );
  return rows[0] || null;
}

// Full menu for the admin "Today's Menu" screen — every active item, every category, unfiltered.
async function getFullMenuForAdmin() {
  return getFullMenu();
}

// Full menu for the customer ordering screen — same shape, but only items
// available right now, so a single fetch can drive both tab browsing and a
// search that spans every category at once (no per-tab round trip).
async function getFullMenuForCustomer() {
  return getFullMenu({ onlyAvailable: true });
}

async function createCategory({ name, displayOrder }) {
  const [result] = await pool.query(
    'INSERT INTO categories (name, displayOrder) VALUES (:name, :displayOrder) RETURNING id',
    { name, displayOrder: displayOrder || 0 }
  );
  return result.insertId;
}

async function updateCategory(id, { name, displayOrder, active }) {
  await pool.query(
    `UPDATE categories SET
       name = COALESCE(:name, name),
       displayOrder = COALESCE(:displayOrder, displayOrder),
       active = COALESCE(:active, active)
     WHERE id = :id`,
    { id, name: name ?? null, displayOrder: displayOrder ?? null, active: active ?? null }
  );
}

async function createItem({ categoryId, name, description, basePrice, displayOrder, variants, modifiers }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [result] = await conn.query(
      `INSERT INTO items (categoryId, name, description, basePrice, displayOrder)
       VALUES (:categoryId, :name, :description, :basePrice, :displayOrder) RETURNING id`,
      { categoryId, name, description: description || null, basePrice, displayOrder: displayOrder || 0 }
    );
    const itemId = result.insertId;

    for (const [i, v] of (variants || []).entries()) {
      await conn.query(
        'INSERT INTO item_variants (itemId, name, priceModifier, displayOrder) VALUES (:itemId, :name, :priceModifier, :i)',
        { itemId, name: v.name, priceModifier: v.priceModifier || 0, i }
      );
    }

    for (const [i, m] of (modifiers || []).entries()) {
      const [modResult] = await conn.query(
        'INSERT INTO item_modifiers (itemId, name, type, displayOrder) VALUES (:itemId, :name, :type, :i) RETURNING id',
        { itemId, name: m.name, type: m.type || 'RADIO', i }
      );
      const modifierId = modResult.insertId;
      for (const [j, optName] of (m.options || []).entries()) {
        await conn.query(
          'INSERT INTO modifier_options (modifierId, name, displayOrder) VALUES (:modifierId, :name, :j)',
          { modifierId, name: optName, j }
        );
      }
    }

    await conn.commit();
    return itemId;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function updateItem(id, { name, description, basePrice, displayOrder, active }) {
  await pool.query(
    `UPDATE items SET
       name = COALESCE(:name, name),
       description = COALESCE(:description, description),
       basePrice = COALESCE(:basePrice, basePrice),
       displayOrder = COALESCE(:displayOrder, displayOrder),
       active = COALESCE(:active, active)
     WHERE id = :id`,
    {
      id,
      name: name ?? null,
      description: description ?? null,
      basePrice: basePrice ?? null,
      displayOrder: displayOrder ?? null,
      active: active ?? null,
    }
  );
}

module.exports = {
  getCategories,
  getItemsByCategory,
  getItemsByIds,
  getVariantsByIds,
  getOptionsForItems,
  setItemAvailability,
  getFullMenuForAdmin,
  getFullMenuForCustomer,
  createCategory,
  updateCategory,
  createItem,
  updateItem,
};
