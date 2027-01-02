import type { YouTubePlayer } from './youtube';

/** Registro singleton do player oficial (fora do store: não é serializável). */
let current: YouTubePlayer | null = null;

export function setPlayerInstance(player: YouTubePlayer | null): void {
  current = player;
}

export function getPlayerInstance(): YouTubePlayer | null {
  return current;
}