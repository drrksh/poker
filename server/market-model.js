// How prices move. Only maths in here: the server runs it once a minute with the
// system's secure random numbers, and scripts/market-sim.js runs it millions of
// times to check that nobody can make a living from it.
//
// Each asset has a hidden fair value that wanders at random. The price sits a hair
// above or below it and is pulled back (mean reversion). How wild things are also
// changes over time, calm spells and storms, and now and then there is news.
//
// The only parts of a move that could be guessed are the pull back to fair value
// and the small overreaction to news. Together they stay below the cost of buying
// and selling again, so there is nothing to gain from guessing them.

// Per day: growth is the average return, vol the usual size of a day's move.
export const ASSETS = {
  TEA: { name: 'Nilgiri Mist Tea', about: 'Sells tea. People drink tea in good years and bad ones.', risk: 'Low', start: 240, growth: 0.0004, vol: 0.006, news: 0.15, shock: 0.012, wobble: 0.0015 },
  RAIL: { name: 'Coromandel Tramways', about: 'Runs trams along the coast. Steady, with the odd strike.', risk: 'Medium', start: 120, growth: 0.0006, vol: 0.011, news: 0.25, shock: 0.022, wobble: 0.0025 },
  KITE: { name: 'Paper Kite Robotics', about: 'Makes delivery drones. Big plans, thin profits.', risk: 'High', start: 85, growth: 0.0008, vol: 0.018, news: 0.35, shock: 0.035, wobble: 0.003 },
  MOON: { name: 'Moonmango', about: 'Nobody is sure what it does. That has never stopped anyone.', risk: 'Very high', start: 60, growth: 0.001, vol: 0.03, news: 0.5, shock: 0.05, wobble: 0.0035 },
};
export const FEE = 0.0075;                 // paid when buying and again when selling
export const DEPOSIT_RATE = 0.0003;        // per day
export const MINUTES = 1440;

const PULL = 1 - 0.5 ** (1 / 45);          // half of a wobble is gone after 45 minutes
const CALM = 1 - 0.5 ** (1 / 360);         // storms fade with a half-life of six hours
const VOLVOL = 0.4 * Math.sqrt(1 - (1 - CALM) ** 2);
export const MAX_OFF = 0.007;              // the price never strays further than this from fair value

export const freshState = (spec) => ({ fair: Math.log(spec.start), off: 0, storm: 0 });
export const priceOf = (s) => Math.exp(s.fair + s.off);

// Moves one asset by one minute. `rnd` gives numbers from 0 to 1. Returns the size
// of a news shock, or 0.
export function step(s, spec, rnd) {
  const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  s.storm += -CALM * s.storm + VOLVOL * normal();
  // Divided by exp(0.16) so that storms do not raise the average size of a move.
  const vol = (spec.vol / Math.sqrt(MINUTES)) * Math.exp(Math.min(1.5, s.storm) - 0.16);
  const chance = spec.news / MINUTES;
  let shock = 0;
  if (rnd() < chance) {
    shock = Math.max(-3, Math.min(3, normal())) * spec.shock;
    s.storm = Math.min(1.5, s.storm + 0.6);
  }
  // The last two terms take out the lift that random moves give an average, so
  // that the average return is spec.growth and nothing more.
  s.fair += spec.growth / MINUTES - (vol * vol) / 2 - chance * (Math.exp((spec.shock * spec.shock) / 2) - 1) + vol * normal() + shock;
  s.off += -PULL * s.off + spec.wobble * Math.sqrt(1 - (1 - PULL) ** 2) * normal() + 0.1 * shock;
  s.off = Math.max(-MAX_OFF, Math.min(MAX_OFF, s.off));
  return shock;
}
