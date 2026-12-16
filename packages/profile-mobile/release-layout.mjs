/** Keep APK and smoke overlay order identical without importing build-time Node dependencies. */
export const mobileReleasePatchNames = Object.freeze([
  '00-fs-search.patch.yml',
  '10-disable.patch.yml',
  '20-workspace.patch.yml',
  '35-mobile-capabilities.patch.yml',
  '40-mobile-presets.patch.yml',
])
