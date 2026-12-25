import { cardRow, rankingList } from './ui.js';

for (const el of document.querySelectorAll('[data-cards]')) el.replaceWith(cardRow(el.dataset.cards));
document.getElementById('ranking-list').replaceWith(rankingList());
