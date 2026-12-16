/** Native bridge IDL - the ONLY contract between JS host packages and Kotlin/Swift.
 *
 * Codegen (build/bridge-codegen.mjs) turns this into:
 *   - src/generated.ts        (typed JS stubs)
 *   - apps/android/.../Bridge.kt  (interface stubs)
 *   - apps/ios/.../Bridge.swift   (protocol stubs)
 * No host package may call a native symbol that is not declared here.
 */

import type { NativeImageCodec } from './image.ts'

export interface BridgeIdl {
  /** Android SAF / iOS security-scoped bookmarks. */
  fs: {
    listRoots(): Promise<Root[]>
    stat(uri: string): Promise<StatInfo>
    readFile(uri: string): Promise<Uint8Array>
    writeFile(uri: string, bytes: Uint8Array): Promise<void>
    readdir(uri: string): Promise<DirEntry[]>
    mkdir(uri: string, recursive: boolean): Promise<void>
    remove(uri: string, recursive: boolean): Promise<void>
    rename(from: string, to: string): Promise<void>
    watch(uri: string, cb: (event: WatchEvent) => void): () => void
  }
  /** Hashing / randomness / constant-time compare. */
  crypto: {
    digest(algo: string, data: Uint8Array): Promise<Uint8Array>
    hmac(algo: string, key: Uint8Array, data: Uint8Array): Promise<Uint8Array>
    randomBytes(n: number): Promise<Uint8Array>
    timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean
  }
  /** Compression. */
  zlib: {
    gzip(data: Uint8Array, level: number): Promise<Uint8Array>
    gunzip(data: Uint8Array): Promise<Uint8Array>
    zstd(data: Uint8Array, level: number): Promise<Uint8Array>
    unzstd(data: Uint8Array): Promise<Uint8Array>
  }
  /** Optional same-filesystem atomic publication where hard links are unavailable. */
  filePublication?: {
    /** Publish without replacing a target; success may consume source, EEXIST preserves both files. */
    publishNewFile(source: string, target: string): Promise<void>
  }
  /** Optional bounded raster codec; absence is an explicit ENOTSUP capability boundary. */
  image?: NativeImageCodec
  /** Process control; iOS rejects with ENOTSUP. */
  process: {
    spawn(argv: string[], opts: SpawnOptions): Promise<{ pid: number }>
    kill(pid: number, signal: string): Promise<void>
  }
  /** Platform data the harness reads through node:os. */
  system: {
    info(): Promise<SystemInfo>
  }
  /** WebView <-> harness transport (replaces the loopback HTTP server). */
  webview: {
    post(message: unknown): void
    onMessage(cb: (message: unknown) => void): () => void
  }
}

export interface Root { readonly id: string; readonly uri: string; readonly writable: boolean }
export interface StatInfo { readonly size: number; readonly mtimeMs: number; readonly isDirectory: boolean; readonly isSymbolicLink: boolean }
export interface DirEntry { readonly name: string; readonly isDirectory: boolean }
export interface WatchEvent { readonly kind: 'change' | 'rename'; readonly uri: string }
export interface SpawnOptions { readonly cwd?: string; readonly env?: Record<string, string>; readonly stdio: 'pipe' | 'inherit' }
export interface SystemInfo { readonly platform: 'android' | 'ios'; readonly arch: string; readonly homedir: string; readonly tmpdir: string; readonly totalmem: number; readonly cpus: number; readonly version: string }

/** The one object the native shell injects into the QuickJS global scope. */
export declare const native: BridgeIdl
