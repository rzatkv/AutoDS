import packageJson from '../package.json'

/**
 * Panel version — the single source of truth is package.json ("version"),
 * currently 1.0.0 (the panel release; README + CHANGELOG agree). About
 * shows this as the panel version; the WHMCS module has its own
 * version (1.1.0) served by GET /whmcs/module/info and shown
 * separately, labelled as the module version. Never hardcode a panel
 * version string in a page — bump package.json and it follows.
 */
export const PANEL_VERSION: string = packageJson.version
