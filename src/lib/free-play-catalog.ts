export const BOOSTPAY_GAME_NAMES = ['Ludo', 'Spin', 'Quiz'] as const;

export const VPS_GAMES = [
  { name: 'Crash', category: 'CRASH' },
  { name: 'Chicken', category: 'INSTANT' },
  { name: 'Mines', category: 'INSTANT' },
  { name: 'Plinko', category: 'INSTANT' },
  { name: 'Dice', category: 'INSTANT' },
  { name: 'Fruit Tower', category: 'INSTANT' },
  { name: 'Thimbles', category: 'INSTANT' },
  { name: 'Crystal', category: 'INSTANT' },
  { name: 'Roulette', category: 'TABLE' },
  { name: 'Lucky Gems', category: 'INSTANT' },
  { name: 'Ace Cascade', category: 'SLOTS' },
  { name: 'Golden Temple', category: 'SLOTS' },
  { name: 'Fruit 777', category: 'SLOTS' },
  { name: 'Money Wheel', category: 'TABLE' },
  { name: 'Blackjack', category: 'TABLE' },
  { name: 'Baccarat', category: 'TABLE' },
  { name: 'Dragon Tiger', category: 'TABLE' },
  { name: 'Andar Bahar', category: 'TABLE' },
  { name: 'Hi-Lo', category: 'INSTANT' },
  { name: 'Keno', category: 'INSTANT' },
  { name: 'Fishing', category: 'INSTANT' },
  { name: 'Penalty', category: 'INSTANT' },
  { name: 'Ace Cascade Gold', category: 'SLOTS' },
  { name: 'Knockout', category: 'INSTANT' },
  { name: 'Football 4 min', category: 'LEGACY' },
  { name: 'Football 5 min', category: 'LEGACY' },
  { name: 'Football 10 min', category: 'VIRTUAL' },
  { name: 'Football 30 min', category: 'VIRTUAL' },
  { name: 'Cricket 3 overs', category: 'LEGACY' },
  { name: 'Cricket 5 overs', category: 'VIRTUAL' },
  { name: 'Cricket 10 overs', category: 'VIRTUAL' },
  { name: 'Basketball 5 min', category: 'VIRTUAL' },
  { name: 'Horse Racing 1200 m', category: 'VIRTUAL' },
  { name: 'Greyhounds 480 m', category: 'VIRTUAL' },
  { name: 'Speedway 5 laps', category: 'VIRTUAL' },
  { name: 'Penalty Shootout', category: 'VIRTUAL' },
] as const;

export type FreePlayKind =
  | 'ludo'
  | 'wheel'
  | 'quiz'
  | 'crash'
  | 'chicken'
  | 'mines'
  | 'plinko'
  | 'dice'
  | 'tower'
  | 'thimbles'
  | 'crystal'
  | 'roulette'
  | 'memory'
  | 'slots'
  | 'blackjack'
  | 'baccarat'
  | 'dragon-tiger'
  | 'andar-bahar'
  | 'hilo'
  | 'keno'
  | 'fishing'
  | 'penalty'
  | 'knockout'
  | 'football'
  | 'cricket'
  | 'basketball'
  | 'race';

/** Every named BoostPay/VPS title has a concrete free-play mini-game renderer. */
export const FREEPLAY_KIND_BY_GAME_NAME: Readonly<Record<string, FreePlayKind>> = {
  Ludo: 'ludo',
  Spin: 'wheel',
  Quiz: 'quiz',
  Crash: 'crash',
  Chicken: 'chicken',
  Mines: 'mines',
  Plinko: 'plinko',
  Dice: 'dice',
  'Fruit Tower': 'tower',
  Thimbles: 'thimbles',
  Crystal: 'crystal',
  Roulette: 'roulette',
  'Lucky Gems': 'memory',
  'Ace Cascade': 'slots',
  'Golden Temple': 'slots',
  'Fruit 777': 'slots',
  'Money Wheel': 'wheel',
  Blackjack: 'blackjack',
  Baccarat: 'baccarat',
  'Dragon Tiger': 'dragon-tiger',
  'Andar Bahar': 'andar-bahar',
  'Hi-Lo': 'hilo',
  Keno: 'keno',
  Fishing: 'fishing',
  Penalty: 'penalty',
  'Ace Cascade Gold': 'slots',
  Knockout: 'knockout',
  'Football 4 min': 'football',
  'Football 5 min': 'football',
  'Football 10 min': 'football',
  'Football 30 min': 'football',
  'Cricket 3 overs': 'cricket',
  'Cricket 5 overs': 'cricket',
  'Cricket 10 overs': 'cricket',
  'Basketball 5 min': 'basketball',
  'Horse Racing 1200 m': 'race',
  'Greyhounds 480 m': 'race',
  'Speedway 5 laps': 'race',
  'Penalty Shootout': 'penalty',
};

export function getFreePlayKind(gameName: string): FreePlayKind | undefined {
  if (!Object.prototype.hasOwnProperty.call(FREEPLAY_KIND_BY_GAME_NAME, gameName)) return undefined;
  return FREEPLAY_KIND_BY_GAME_NAME[gameName];
}
