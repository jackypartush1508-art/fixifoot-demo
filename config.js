// Fixifoot cloud CRM (Supabase project "fixifoot", ref kbeplmkinzynpelatzqs, ap-southeast-1).
// Publishable (public) key only – safe in the browser; all data access is enforced by RLS. NEVER put the service_role / secret key here.
// Set url/anonKey to '' to run fully offline (on-device CRM + PIN 1234).
// v18.0: unified default pricing across customer and staff screens (overridable per product).
window.FIXI_PRICES = { default: 39900 };
// v17.0: live engine tunnel (compact=1).
window.FIXI_ENGINE_URL = 'https://engine-45-77-172-212.sslip.io';
window.FIXI_CLOUD = { url: 'https://kbeplmkinzynpelatzqs.supabase.co', anonKey: 'sb_publishable_GWSLxUru_43lGSV8kICT_A_vvWt3ayJ' };

// Minimum Overall fit (%) required for each foot before confirming or sending an insole to production.
window.FIT_MIN_PCT = 90;
