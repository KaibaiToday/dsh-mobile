/** Expose Windows parsing without replacing the mobile POSIX default. */
import { win32 } from './index.ts'
export const { sep, delimiter, isAbsolute, normalize, join, resolve, relative, dirname, basename, extname, parse, format, toNamespacedPath } = win32
export default win32
