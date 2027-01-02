import type { FreePlayKind } from './free-play-catalog';

export type FreePlayStatus = 'ready' | 'playing' | 'finished';

export type FreePlayAction = {
  type: string;
  actionId?: string;
  [key: string]: unknown;
};

export type PublicFreePlaySession = {
  id: string;
  gameName: string;
  kind: FreePlayKind;
  status: FreePlayStatus;
  score: number;
  message: string;
  state: Record<string, unknown>;
  createdAt: number;
  expiresAt: number;
};
