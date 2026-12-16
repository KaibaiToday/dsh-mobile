// Stub for node-addon-require-builtin.
//
// The real addon reaches into Node's internal module table so Cordis can hot-swap
// plugin modules at runtime. QuickJS has no such table, and the caller already
// handles its absence: profile-boot's fromInternal() returns undefined when it cannot
// obtain the internal loader, and runtime interception then installs nothing.
//
// Returning undefined (rather than throwing) is the documented-shape answer: the
// capability is absent, and pretending otherwise would hide the loss of hot reload.

export function requireBuiltin() {
  return undefined
}

export default { requireBuiltin }
