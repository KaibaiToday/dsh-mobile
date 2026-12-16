/** Host half of the mobile shell plugin.
 *
 * Upstream's dual-face packages keep this half for Host-side registration
 * (route, injection, settings) and put everything visual under ./client.
 * We have nothing to register yet: the viewport hint is emitted by the native
 * shell, not by the Host. Keeping the file means the package already has the
 * shape upstream's module scanner expects, so adding Host work later is additive.
 */
export {}
