// access.mjs — who is asking, and what they may see: sign-in through a trusted reverse proxy, and
// groups on maps, layers and tools.
//
// The model is Hajk's (upstream/hajk/apps/backend/.env.example, AD_* settings; v2
// config.service.js washMapConfig): IIS signs the user in with Windows authentication and passes
// the account name on in a header; the header is believed only from the proxy's own address.
// Where hajkigo differs, on purpose:
// - Restrictions hold with sign-in off: a restricted map, layer or tool is then hidden from
//   everyone (Hajk serves the whole config when AD is off).
// - Sign-in on with no trusted proxy address is refused at start (Hajk logs a warning and then
//   trusts every address).
// - A request without a user name sees what is open to everyone (Hajk refuses the map).
// - Groups are compared without regard to case, as Active Directory compares names.
//
// Settings (environment or .env):
//   HAJKIGO_AUTH                 "header" turns sign-in on; unset or "off" leaves it off
//   HAJKIGO_AUTH_TRUSTED_IPS     comma list of the proxy's addresses as this server sees them (required)
//   HAJKIGO_AUTH_USER_HEADER     default X-Control-Header (Hajk's AD_TRUSTED_HEADER default)
//   HAJKIGO_AUTH_GROUP_HEADER    default X-Control-Group-Header (Hajk's AD_TRUSTED_GROUP_HEADER default)
//   HAJKIGO_ADMIN_GROUPS         comma list; a signed-in member may use the admin through the proxy

export const AUTH_OFF = "off";
export const AUTH_HEADER = "header";
const DEFAULT_USER_HEADER = "X-Control-Header";
const DEFAULT_GROUP_HEADER = "X-Control-Group-Header";
// Hajk's check of a user name (v2 adbase.service.js isUserValid: ^[A-Za-z0-9-_]+). A dot is allowed
// too: sAMAccountNames such as "anna.berg" are common in Swedish municipalities.
export const USER_NAME = /^[A-Za-z0-9._-]{1,104}$/;
// Node lists an IPv4 peer on a dual-stack socket as ::ffff:a.b.c.d.
const IPV4_MAPPED = "::ffff:";

export class AccessError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const list = (s) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const bareAddress = (a) => (a?.startsWith(IPV4_MAPPED) ? a.slice(IPV4_MAPPED.length) : a);

// The settings, checked: a wrong one stops the server rather than opening it.
export function authSettings(env = process.env) {
  const mode = env.HAJKIGO_AUTH || AUTH_OFF;
  if (![AUTH_OFF, AUTH_HEADER].includes(mode)) {
    throw new Error(`HAJKIGO_AUTH must be "${AUTH_OFF}" or "${AUTH_HEADER}", not "${mode}"`);
  }
  const trustedIps = new Set(list(env.HAJKIGO_AUTH_TRUSTED_IPS).map(bareAddress));
  if (mode === AUTH_HEADER && trustedIps.size === 0) {
    throw new Error("HAJKIGO_AUTH=header needs HAJKIGO_AUTH_TRUSTED_IPS, the reverse proxy's address(es)");
  }
  return {
    mode,
    trustedIps,
    // Node gives header names in lower case.
    userHeader: (env.HAJKIGO_AUTH_USER_HEADER || DEFAULT_USER_HEADER).toLowerCase(),
    groupHeader: (env.HAJKIGO_AUTH_GROUP_HEADER || DEFAULT_GROUP_HEADER).toLowerCase(),
    adminGroups: list(env.HAJKIGO_ADMIN_GROUPS),
  };
}

export const ANONYMOUS = Object.freeze({ name: null, groups: Object.freeze([]) });

// The user of one request: { name, groups } or ANONYMOUS. memberships maps a lower-case user name
// to groups kept in the database (config.user_group), added to those the proxy sends.
export function identify(req, settings, memberships = new Map()) {
  if (settings.mode === AUTH_OFF) return ANONYMOUS;
  const raw = req.headers[settings.userHeader];
  const fromProxy = settings.trustedIps.has(bareAddress(req.socket.remoteAddress));
  if (!fromProxy) {
    // Someone reaching the server directly and naming a user is trying to be that user.
    if (raw !== undefined) throw new AccessError(403, `${settings.userHeader} is only accepted from the sign-in proxy`);
    return ANONYMOUS;
  }
  if (!raw) return ANONYMOUS;
  // IIS's LOGON_USER is DOMAIN\name; the name is the part after the last backslash (as Hajk).
  const name = String(raw).split("\\").pop().trim();
  if (!USER_NAME.test(name)) throw new AccessError(400, "the sign-in proxy sent a user name that is not valid");
  const sent = list(req.headers[settings.groupHeader]);
  const kept = memberships.get(name.toLowerCase()) ?? [];
  return { name, groups: [...new Set([...sent, ...kept].map((g) => g.toLowerCase()))] };
}

// Open to this user? An empty or missing list means everyone (Hajk's visibleForGroups).
export function allows(groups, user) {
  if (!groups?.length) return true;
  return groups.some((g) => user.groups.includes(g.toLowerCase()));
}

// An admin through the proxy: signed in, and in one of HAJKIGO_ADMIN_GROUPS (none set = nobody).
export const isAdmin = (user, settings) =>
  settings.adminGroups.length > 0 && user.name !== null && allows(settings.adminGroups, user);

// Maps this user may open.
export const visibleMaps = (config, user) => [...config.maps.values()].filter((m) => allows(m.groups, user));

// May this user read this layer's data? Its own groups must allow them, and so must at least one
// map that shows it: a layer of an internal map is internal, whatever its own list says.
export function layerAllowed(config, layerId, user) {
  const layer = config.layers.get(layerId);
  if (!layer || !allows(layer.groups, user)) return false;
  return config.mapLayers.some((ml) => ml.layer_id === layerId && allows(config.maps.get(ml.map_id)?.groups, user));
}

// Open to someone who is not signed in? Decides whether a shared cache may keep its tiles.
export const layerPublic = (config, layerId) => layerAllowed(config, layerId, ANONYMOUS);

// Tools of a map this user may use: tool_groups is { tool: [groups] }, a tool not named is open.
export const allowedTools = (map, user) => map.tools.filter((t) => allows(map.tool_groups?.[t], user));

// The groups columns, checked by loadConfig: lists of names, and tool_groups only for tools the map has.
export function checkGroups(kind, row) {
  const isNames = (v) => Array.isArray(v) && v.every((g) => typeof g === "string" && g.trim() === g && g !== "");
  if (row.groups != null && !isNames(row.groups)) throw new Error(`${kind} ${row.id}: groups must be a list of names`);
  if (kind !== "map") return;
  const tg = row.tool_groups ?? {};
  if (typeof tg !== "object" || Array.isArray(tg)) throw new Error(`map ${row.id}: tool_groups must be an object`);
  for (const [tool, groups] of Object.entries(tg)) {
    if (!row.tools.includes(tool)) throw new Error(`map ${row.id}: tool_groups names ${tool}, which the map does not have`);
    if (!isNames(groups)) throw new Error(`map ${row.id}: tool_groups.${tool} must be a list of names`);
  }
}
