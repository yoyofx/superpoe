declare module 'pako' {
  export interface DeflateOptions {
    level?: number
    raw?: boolean
    gzip?: boolean
    windowBits?: number
    memLevel?: number
    strategy?: number
  }
  export interface InflateOptions {
    raw?: boolean
    to?: 'string'
  }
  export function deflate(data: string | Uint8Array, options?: DeflateOptions): Uint8Array
  export function deflateRaw(data: string | Uint8Array, options?: DeflateOptions): Uint8Array
  export function inflate(data: Uint8Array, options?: InflateOptions): Uint8Array
  export function inflateRaw(data: Uint8Array, options?: InflateOptions): Uint8Array
}
