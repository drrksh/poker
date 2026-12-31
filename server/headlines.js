// News for the market, put together from parts. The news and the price change
// arrive in the same minute, so reading it first gives nobody a head start.

const PARTS = {
  TEA: {
    up: [['A cool, wet month', 'A celebrity chai recipe', 'A big hotel order', 'A prize at the Kochi tea fair'], ['fills the warehouses of', 'sends buyers to', 'lifts orders at', 'brings queues to']],
    down: [['A dry spell', 'A mix-up with the labels', 'A cold brew craze', 'A late harvest'], ['hurts', 'slows down', 'leaves empty shelves at', 'worries']],
  },
  RAIL: {
    up: [['A new line to the harbour', 'A festival weekend', 'Cheaper electricity', 'A ten-year city contract'], ['fills the trams of', 'pleases', 'helps', 'is good news for']],
    down: [['A two-day strike', 'A flooded depot', 'A broken signal box', 'A new bus lane'], ['stops', 'costs', 'hits', 'takes riders from']],
  },
  KITE: {
    up: [['A drone that delivers hot samosas', 'A patent win', 'A hospital contract', 'A sold-out launch'], ['has everyone talking about', 'sends investors to', 'changes the mood at', 'opens doors for']],
    down: [['A drone stuck in a palm tree', 'A recall of 900 rotors', 'A missed deadline', 'A flock of angry crows'], ['embarrasses', 'costs', 'grounds', 'spoils the week for']],
  },
  MOON: {
    up: [['A mysterious countdown', 'A cartoon mango', 'A rumour nobody can trace', 'A very confident podcast'], ['sends people running to', 'starts a rush on', 'lights a fire under', 'does wonders for']],
    down: [['A deleted website', 'A founder on a long holiday', 'A second, cheaper mango', 'An awkward interview'], ['empties the room at', 'takes the air out of', 'scares people away from', 'is bad news for']],
  },
};
const NAMES = { TEA: 'Nilgiri Mist Tea', RAIL: 'Coromandel Tramways', KITE: 'Paper Kite Robotics', MOON: 'Moonmango' };

export function headline(asset, size, rnd) {
  const [causes, verbs] = PARTS[asset][size > 0 ? 'up' : 'down'];
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  return `${pick(causes)} ${pick(verbs)} ${NAMES[asset]}.`;
}
