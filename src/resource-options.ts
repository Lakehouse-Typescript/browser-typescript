export interface ResourceOptions {
  /** Resolve stylesheet web fonts with the built-in font loading and text layout modules. */
  fontLoading?: boolean
  /** HTTP transport. Receives a URL, manual redirects and a cancellation signal. */
  fetch?: typeof fetch
  /** Milliseconds allowed per request, including redirects and body reads. Defaults to 15,000. */
  timeout?: number
  /** Maximum bytes for one response after decompression. Defaults to 8 MiB. */
  maxBytes?: number
  /** Root directory for file URLs. Set this to enable local files. */
  fileRoot?: string
  /** Linked stylesheets, images and enabled page scripts. Same origin also allows embedded data URLs. */
  subresources?: "none" | "same-origin" | "all"
  /** Maximum unique linked resources and inline SVGs per page. Defaults to 128. */
  maxAssets?: number
  /** Maximum combined asset bytes per page. Defaults to 32 MiB. */
  maxAssetBytes?: number
}

export interface AssetError {
  url: string
  message: string
}
