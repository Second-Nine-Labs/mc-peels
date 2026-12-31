import type { DishIngredient } from './plan';

/** 300 → "5 hr", 90 → "1 hr 30 min", 45 → "45 min". */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} hr ${rest} min` : `${hours} hr`;
}

/** "6 each chicken thighs" reads as a database row; drop the filler unit. */
export function formatIngredient({ name, quantity, unit, pantry }: DishIngredient): string {
  if (pantry) return `${name} (from your pantry)`;
  return [quantity, unit === 'each' ? undefined : unit, name].filter(Boolean).join(' ');
}
