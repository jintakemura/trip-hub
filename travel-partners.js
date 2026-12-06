/* Public links only. Keep private API keys, booking details and user identifiers out.
 * To enable a signed campaign add {category, brand, label, url, kind, until}.
 * category: stay | transport | activity | local. kind: affiliate | sponsor.
 * until: YYYY-MM-DD (inclusive in Japan). Use the exact approved HTTPS landing
 * URL incl. a static campaign tag. Unconfigured/expired offers never render.
 */
window.tripCampaigns = [];
