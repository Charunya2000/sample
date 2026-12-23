/**
 * agentRoutes.js
 * URL path for each agent page (app/<route>/page.js). Keys match AGENT_CONFIG in src/agents.js.
 */

export const HOME_ROUTE = "/cmat/cmat-assistant";

export const AGENT_ROUTES = Object.freeze({
  intake: "/cmat/cmat-assistant",
  qa: "/cmat/cmat-assistant",
  score: "/cmat/cmat-assistant",
});

export function routeForAgent() {
  return HOME_ROUTE;
}

/** Portal navigation keeps every CMAT agent at /nps/cmat; query state is handled by the workspace. */
export function agentKeyFromPath() {
  return null;
}
