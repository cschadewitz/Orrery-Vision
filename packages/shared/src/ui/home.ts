import type { Input } from "../input.js";
import { waitingItems } from "./data.js";
import type { Route, Step, World } from "./screen.js";

/** Where the arrow is on a home. Kept by key, so a new ask never moves the person off their card. */
export interface Spot {
  key?: string;
  index: number;
}

export interface Stop {
  key: string;
  open: Route;
}

export function spotIndex(state: Spot, stops: readonly Stop[]): number {
  const found = stops.findIndex((stop) => stop.key === state.key);
  return found >= 0 ? found : Math.min(state.index, Math.max(0, stops.length - 1));
}

/** Hold on to the current card when data changes. */
export function settle<S extends Spot>(state: S, stops: readonly Stop[]): S {
  const index = spotIndex(state, stops);
  const key = stops[index]?.key;
  return index === state.index && key === state.key ? state : { ...state, index, key };
}

/**
 * The same moves on every home: swipe goes through the stops, one more swipe past either end is
 * Places, tap opens, double-tap leaves the app.
 */
export function homeInput<S extends Spot>(state: S, input: Input, world: World, stops: readonly Stop[]): Step<S> {
  const action = input.action;
  if (action.do === "back") return { state, leave: true };
  const index = spotIndex(state, stops);
  if (action.do === "move") {
    const next = index + (action.dir === "down" ? 1 : -1);
    const stop = stops[next];
    return stop ? { state: { ...state, index: next, key: stop.key } } : { state, open: { to: "places" } };
  }
  if (action.do !== "select") return { state };
  if (!world.online) return { state, effects: [{ type: "refresh" }] };
  const stop = stops[index];
  return stop ? { state: { ...state, index, key: stop.key }, open: stop.open } : { state, open: { to: "places" } };
}

export const waitingStops = (world: World): Stop[] => waitingItems(world).map((item) => ({ key: item.key, open: item.open }));
