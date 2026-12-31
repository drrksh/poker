// The shop: things that change how you look at a table and nothing else.
// The drawings themselves are in public/js/looks.js, under the same ids.

import { q, transaction, log, getUser } from './db.js';
import { RuleError } from './table.js';

export const SLOTS = {
  cloth: 'Table cloths', rail: 'Table designs', chips: 'Chip styles', avatar: 'Avatars',
  frame: 'Avatar frames', name: 'Name styles', title: 'Titles',
};
const RARITY = [[5_000, 'Common'], [40_000, 'Uncommon'], [200_000, 'Rare'], [1_000_000, 'Epic'], [Infinity, 'Legendary']];

// id, name, price, and for a few of them how many will ever exist.
const LIST = {
  cloth: [
    ['navy', 'Midnight navy', 1_000], ['plum', 'Plum', 1_000], ['rust', 'Burnt orange', 2_500], ['slate', 'Slate', 2_500],
    ['pinstripe', 'Pinstripe', 12_000], ['check', 'Chessboard', 18_000], ['lotus', 'Lotus pond', 60_000],
    ['stars', 'Clear night', 150_000], ['aurora', 'Northern lights', 750_000], ['brocade', 'Gold brocade', 3_000_000]],
  rail: [
    ['walnut', 'Walnut', 3_000], ['ivory', 'Ivory leather', 8_000], ['copper', 'Hammered copper', 30_000],
    ['marble', 'Black marble', 120_000], ['neon', 'Neon tube', 400_000], ['peacock', 'Peacock', 2_000_000]],
  chips: [
    ['mono', 'Black and white', 1_500], ['candy', 'Sweet shop', 4_000], ['glass', 'Sea glass', 20_000],
    ['clay', 'Old clay', 45_000], ['holo', 'Hologram', 500_000], ['diamond', 'Diamond edge', 2_500_000]],
  avatar: [
    ['cat', 'Alley cat', 2_000], ['owl', 'Night owl', 2_000], ['cactus', 'Cactus', 4_000], ['fox', 'Fox', 6_000],
    ['dice', 'Loaded dice', 9_000], ['rocket', 'Rocket', 20_000], ['octopus', 'Octopus', 35_000], ['moon', 'Moon', 90_000],
    ['tiger', 'Tiger', 250_000], ['phoenix', 'Phoenix', 900_000], ['crown', 'The crown', 10_000_000, 1]],
  frame: [
    ['brass', 'Brass ring', 1_500], ['rope', 'Rope', 5_000], ['petals', 'Petals', 18_000], ['sparks', 'Sparks', 70_000],
    ['flame', 'Flame', 300_000], ['orbit', 'Orbit', 1_200_000], ['eclipse', 'Eclipse', 5_000_000, 3]],
  name: [
    ['slant', 'Slanted', 1_000], ['mint', 'Mint', 3_000], ['sign', 'Signwriter', 25_000], ['gold', 'Gold leaf', 100_000],
    ['ember', 'Ember', 400_000], ['prism', 'Prism', 1_500_000]],
  title: [
    ['tea', 'On a tea break', 500], ['folds', 'Folds beautifully', 500], ['reads', 'Reads people', 2_000], ['rat', 'River rat', 5_000],
    ['storm', 'Quiet storm', 8_000], ['limps', 'Never limps', 15_000], ['deep', 'Deep stack', 40_000], ['house', 'House favourite', 120_000],
    ['roller', 'High roller', 350_000], ['captain', 'Table captain', 900_000], ['legend', 'Living legend', 5_000_000, 5]],
};

export const ITEMS = new Map();
for (const [slot, rows] of Object.entries(LIST)) {
  for (const [key, name, price, stock] of rows) {
    ITEMS.set(`${slot}-${key}`, { id: `${slot}-${key}`, slot, name, price, stock: stock ?? null, rarity: RARITY.find(([top]) => price < top)[1] });
  }
}

const sold = (id) => q('SELECT COUNT(*) AS n FROM owned_items WHERE item_id = ?').get(id).n;
const owns = (userId, id) => !!q('SELECT 1 FROM owned_items WHERE user_id = ? AND item_id = ?').get(userId, id);

// Everything a player is wearing: { frame: 'frame-rope', title: 'title-tea', ... }
export function lookOf(userId) {
  const look = {};
  for (const { slot, item_id: id } of q('SELECT slot, item_id FROM equipped WHERE user_id = ?').all(userId)) if (ITEMS.has(id)) look[slot] = id;
  return look;
}
export const titleOf = (look) => ITEMS.get(look?.title)?.name ?? null;

export function shopFor(userId) {
  const mine = new Set(q('SELECT item_id FROM owned_items WHERE user_id = ?').all(userId).map((r) => r.item_id));
  return {
    slots: SLOTS,
    look: lookOf(userId),
    items: [...ITEMS.values()].map((i) => ({ ...i, left: i.stock === null ? null : Math.max(0, i.stock - sold(i.id)), owned: mine.has(i.id) })),
  };
}

export function buyItem(userId, id) {
  const item = ITEMS.get(String(id));
  if (!item) throw new RuleError('The shop does not have that.');
  transaction(() => {
    if (owns(userId, item.id)) throw new RuleError('You already own this.');
    if (item.stock !== null && sold(item.id) >= item.stock) throw new RuleError('The last one is gone.');
    const { changes } = q('UPDATE users SET wallet = wallet - ? WHERE id = ? AND wallet >= ?').run(item.price, userId, item.price);
    if (!changes) throw new RuleError(`You need ${(item.price - getUser(userId).wallet).toLocaleString('en-IN')} more chips in your wallet.`);
    q('INSERT INTO owned_items VALUES (?, ?, ?, ?)').run(userId, item.id, item.price, Date.now());
    q('INSERT INTO equipped VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET item_id = excluded.item_id').run(userId, item.slot, item.id);
    log(userId, `shop ${item.id}`, -item.price);
  });
}

// id null takes off whatever is in the slot.
export function wearItem(userId, slot, id) {
  if (!Object.hasOwn(SLOTS, slot)) throw new RuleError('There is no such kind of item.');
  if (id === null) { q('DELETE FROM equipped WHERE user_id = ? AND slot = ?').run(userId, slot); return; }
  if (ITEMS.get(String(id))?.slot !== slot || !owns(userId, id)) throw new RuleError('You do not own that.');
  q('INSERT INTO equipped VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET item_id = excluded.item_id').run(userId, slot, id);
}
