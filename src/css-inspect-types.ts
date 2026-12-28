export interface DeclarationSource {
  /** The declaring element, or the owner of an inherited declaration. */
  element: string
  /** Final stylesheet URL after redirects, or the containing document URL for embedded CSS. */
  url?: string
  /** Zero-based index among style and stylesheet link elements, in document order. */
  sheetIndex?: number
  /** One-based CSS coordinates, relative to the sheet or style attribute. */
  line?: number
  column?: number
}

export interface DeclarationTrace {
  origin: "user-agent" | "presentation" | "stylesheet" | "inline"
  selector: string | null
  /** Authored property, including shorthands and logical names. */
  property: string
  value: string
  /** Value of the physical longhand after substitution and expansion. */
  resolved: string | null
  important: boolean
  /** ID, class and type counts. Inline style precedence is identified by origin. */
  specificity: [number, number, number]
  layer?: string
  source: DeclarationSource
  /** Computed custom properties referenced by this declaration. */
  variables?: Record<string, string | null>
  /** Variable substitution failed or produced an invalid value. */
  invalidAtComputedValueTime?: boolean
}

export interface PropertyTrace {
  computed: string | null
  /** The strongest declaration, including a supplying ancestor for inherited values. */
  winner: DeclarationTrace | null
  /** Lower-priority declarations, strongest first. */
  overridden: DeclarationTrace[]
  /** Declarations discarded before the cascade. */
  invalid: DeclarationTrace[]
  inheritedFrom?: string
  /** Source used by an explicit inherit, revert or revert-layer. */
  suppliedBy?: DeclarationTrace
}

export type Cascade = Record<string, PropertyTrace>
