/** Expose the POSIX path face for exact builtin subpath imports. */
import { posix } from './index.ts'
export const { sep, delimiter, isAbsolute, normalize, join, resolve, relative, dirname, basename, extname, parse, format, toNamespacedPath } = posix
export default posix
